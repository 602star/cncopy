import { config as loadEnv } from 'dotenv';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { findRepoRoot } from '@cncopy/shared';
import { attachAnalytics } from './analytics.mjs';
export { analyticsPath } from './analytics.mjs';
import * as schema from './schema';

/**
 * 本地开发数据层:SQLite(better-sqlite3)。
 *
 * DATABASE_URL 语义由「PostgreSQL 连接串」切换为「SQLite 文件路径」:
 *   - 支持 file:./data/cncopy.db 与绝对/相对路径;
 *   - 未设置时默认落到仓库根 data/cncopy.db;
 *   - 相对路径统一以仓库根(pnpm-workspace.yaml 所在目录)为基准,避免不同
 *     package 的 cwd 差异导致 seed / migrate / web / admin 指向不同文件。
 *
 * 注意:`.env` 的加载已由 import 期副作用改为「首次建连接时惰性加载」,
 * 避免「import 一个数据层库却产生文件 I/O 副作用」。env 加载是幂等的
 * (override=false,不覆盖已由进程环境或 app 级 .env 提供的同名变量)。
 */

let envLoaded = false;

/** 惰性 + 幂等地加载仓库根 `.env`(仅在首次建连接时执行一次)。 */
function ensureEnvLoaded(): void {
  if (envLoaded) return;
  loadEnv({ path: path.join(findRepoRoot(process.cwd()), '.env') });
  envLoaded = true;
}

export function resolveDbFile(connectionString?: string): string {
  ensureEnvLoaded();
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

/** 打开一个 SQLite 连接(规范命名:单连接而非连接池)。 */
export function createConnection(connectionString?: string): Database.Database {
  const file = resolveDbFile(connectionString);
  if (file !== ':memory:') {
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -16000');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  try {
    attachAnalytics(db, file);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * @deprecated 使用 createConnection;better-sqlite3 是单连接而非连接池。
 * 保留此别名以避免一次性破坏所有调用方,后续逐步收敛。
 */
export function createPool(connectionString?: string): Database.Database {
  return createConnection(connectionString);
}

export function createDb(db: Database.Database = createConnection()): Db {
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
