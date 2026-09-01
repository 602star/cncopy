import 'dotenv/config';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { createDb, createPool, snapshotDbTo } from '../src/index';
import { projects, sites } from '../src/schema';

/**
 * 备份/恢复运行时验收(D5 原语):
 *   建库+migrate+seed → 在线快照 → 销毁原库(含 -wal/-shm)→ 从快照还原 → 断言一致。
 * 用法: pnpm --filter @cncopy/db verify:backup
 * 自包含:临时目录内的文件型 SQLite,不触碰 DATABASE_URL 指向的真实控制库。
 */

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  console.log(`  [${cond ? 'ok' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

async function main(): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), 'cncopy-backup-'));
  const dbPath = path.join(dir, 'cncopy.db');
  const snapshotPath = path.join(dir, 'snapshot.db');

  // 1) 建库 + migrate + seed
  const pool = createPool(dbPath);
  const db = createDb(pool);
  const migrationsFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
  migrate(db, { migrationsFolder });
  const proj = await db.insert(projects).values({ key: 'backup', name: 'Backup' }).returning().get();
  await db.insert(sites).values({ project_id: proj.id, domain: 'backup.example.cn', status: 'ACTIVE' }).returning().get();
  pool.close();

  // 2) 在线快照
  await snapshotDbTo(snapshotPath, dbPath);
  check('snapshot exists', existsSync(snapshotPath));

  // 3) 销毁原库(含 -wal/-shm)
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  check('original db removed', !existsSync(dbPath));

  // 4) 从快照还原
  copyFileSync(snapshotPath, dbPath);

  // 5) 断言内容一致
  const restoredPool = createPool(dbPath);
  const restored = createDb(restoredPool);
  const sitesRows = await restored.select().from(sites);
  const projectsRows = await restored.select().from(projects);
  const firstSite = sitesRows[0];
  const firstProj = projectsRows[0];
  check(
    'restored sites',
    sitesRows.length === 1 && firstSite?.domain === 'backup.example.cn',
    JSON.stringify(sitesRows.map((s) => s.domain)),
  );
  check(
    'restored projects',
    projectsRows.length === 1 && firstProj?.key === 'backup',
    JSON.stringify(projectsRows.map((p) => p.key)),
  );
  restoredPool.close();

  rmSync(dir, { recursive: true, force: true });

  console.log(failures === 0 ? '\nBackup acceptance: PASS' : `\nBackup acceptance: ${failures} FAILURE(S)`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
