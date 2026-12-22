import console from 'node:console';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

/**
 * 纯运行时 SQLite 迁移脚本（不依赖 drizzle-kit / tsx）。
 *
 * 在 standalone 目录（apps/admin/run-migrate.mjs）或仓库根（scripts/run-migrate.mjs）
 * 均可直接通过 `node` 执行；供 admin 容器启动前与 Web 一键更新切换版本前调用。
 */

// Old Docker launchers would mark Admin alone as sufficient and cannot coordinate a restore.
// Abort before any migrations or runtime switch, including upgrades initiated from v0.0.1.
if (process.env.APP_RUNTIME_DIR && existsSync(path.join(process.env.APP_RUNTIME_DIR, 'image-id')) &&
    !process.env.CNCOPY_RUNTIME_CONTROL) {
  throw new Error('请先按 README 的 v0.0.1 升级说明更新 Docker 启动脚本，再执行后台升级。');
}

function findRoot(startDir) {
  let dir = startDir;
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function loadRuntimePackage(root, name, subpath = '') {
  const req = createRequire(path.join(root, 'package.json'));
  const specifier = subpath ? `${name}/${subpath}` : name;
  try {
    return req(specifier);
  } catch {
    const pnpmDir = path.join(root, 'node_modules', '.pnpm');
    if (existsSync(pnpmDir)) {
      const entry = readdirSync(pnpmDir).find((item) => item.startsWith(`${name}@`));
      if (entry) {
        const pkgPath = path.join(pnpmDir, entry, 'node_modules', name, subpath);
        return req(pkgPath);
      }
    }
    throw new Error(`Unable to resolve runtime package "${specifier}" from ${root}`);
  }
}

function resolveDbPath(root) {
  const raw = (process.env.DATABASE_URL ?? '').trim().replace(/^file:/, '');
  if (raw === ':memory:') return ':memory:';
  if (!raw) return path.join(root, 'data', 'cncopy.db');
  return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
}

const scriptDir = path.dirname(fileURLToPath(new URL('.', import.meta.url)));
const root = findRoot(scriptDir);
const migrationsDir =
  process.env.CNCOPY_MIGRATIONS_DIR || path.join(root, 'packages', 'db', 'migrations');

if (!existsSync(migrationsDir)) {
  throw new Error(`Migrations folder not found: ${migrationsDir}`);
}

const Database = loadRuntimePackage(root, 'better-sqlite3');
const { drizzle } = loadRuntimePackage(root, 'drizzle-orm', 'better-sqlite3');
const { migrate } = loadRuntimePackage(root, 'drizzle-orm', 'better-sqlite3/migrator');

const dbFile = resolveDbPath(root);
if (dbFile !== ':memory:') {
  mkdirSync(path.dirname(dbFile), { recursive: true });
}

const conn = new Database(dbFile);
try {
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');
  conn.pragma('busy_timeout = 5000');
  migrate(drizzle(conn), { migrationsFolder: migrationsDir });
  const { splitAnalytics } = await import(pathToFileURL(path.join(root, 'packages/db/src/analytics.mjs')).href);
  // During an online update the outgoing release is still serving requests.
  // The launcher runs this again for the selected release before opening its boot gate.
  const running = process.env.CNCOPY_RELEASE_DIR;
  if (!running || path.resolve(running, 'admin') === root) splitAnalytics(conn, dbFile);
  console.log(`[migrate] SQLite migrations up to date (${dbFile}).`);
} finally {
  conn.close();
}
