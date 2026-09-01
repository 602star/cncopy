import { config as loadEnv } from 'dotenv';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

/**
 * 本地开发数据层:SQLite(better-sqlite3)。
 *
 * DATABASE_URL 语义由「PostgreSQL 连接串」切换为「SQLite 文件路径」:
 *   - 支持 file:./data/cncopy.db 与绝对/相对路径;
 *   - 未设置时默认落到仓库根 data/cncopy.db;
 *   - 相对路径统一以仓库根(pnpm-workspace.yaml 所在目录)为基准,避免不同
 *     package 的 cwd 差异导致 seed / migrate / web / admin 指向不同文件。
 */

function findRepoRoot(start: string): string {
  let dir = path.resolve(start);
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(start);
}

// 显式加载仓库根的 `.env`。Next.js 应用（admin/web）经 turbo 启动时 cwd 是其
// 自身 package 目录（apps/admin、apps/web），默认的 dotenv 只会读 cwd/.env，
// 从而漏掉 monorepo 根目录的 `.env`，导致 ADMIN_PASSWORD / SESSION_SECRET /
// TICKET_SIGNING_SECRET 等在运行时为空。override 保持 false：不覆盖已由
// 进程环境或 app 级 .env 提供的同名变量。
loadEnv({ path: path.join(findRepoRoot(process.cwd()), '.env') });

export function resolveDbFile(connectionString?: string): string {
  const raw = (connectionString ?? process.env.DATABASE_URL ?? '').trim();
  const stripped = raw.replace(/^file:/, '');
  if (stripped === ':memory:') return ':memory:';
  if (stripped.startsWith('\\\\') || stripped.startsWith('//')) {
    console.warn(
      '[cncopy/db] DATABASE_URL 指向 UNC/远程路径;SQLite 单文件须同机部署,跨机共享会破坏锁语义,请改用本地路径。',
    );
  }
  const root = findRepoRoot(process.cwd());
  if (!stripped) return path.join(root, 'data', 'cncopy.db');
  return path.isAbsolute(stripped) ? stripped : path.resolve(root, stripped);
}

export type Db = BetterSQLite3Database<typeof schema>;

/**
 * 返回 db 包的 migration 目录绝对路径(相对仓库根定位,不依赖调用方 cwd)。
 * 供验收脚本 / CLI 定位迁移 SQL;services 等消费方也能复用,避免各自硬编码路径。
 */
export function migrationsFolder(): string {
  return path.join(findRepoRoot(process.cwd()), 'packages', 'db', 'migrations');
}

/** 打开一个 SQLite 连接(保留旧名 createPool 以兼容调用方)。 */
export function createPool(connectionString?: string): Database.Database {
  const file = resolveDbFile(connectionString);
  if (file !== ':memory:') {
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}

export function createDb(db: Database.Database = createPool()): Db {
  return drizzle(db, { schema });
}

/** 数据库连通性探测,供 health endpoint 使用。 */
export async function ping(db: Database.Database): Promise<boolean> {
  try {
    db.prepare('SELECT 1').get();
    return true;
  } catch {
    return false;
  }
}
