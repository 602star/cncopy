import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { splitAnalytics } from './analytics.mjs';
import { resolveDbFile, createConnection, createDb, migrationsFolder } from './client';

/**
 * 纯运行时 SQLite 迁移入口（不依赖 drizzle-kit / tsx）。
 *
 * 供 admin 容器启动前自动迁移，以及后续 Web 一键更新切换版本前执行。
 * 迁移本身由 Drizzle 维护 `__drizzle_migrations` 表，重复执行完全幂等。
 */
export function runMigrations(
  connectionString?: string,
  folder: string = migrationsFolder(),
): void {
  const conn = createConnection(connectionString);
  try {
    migrate(createDb(conn), { migrationsFolder: folder });
    splitAnalytics(conn, resolveDbFile(connectionString));
  } finally {
    conn.close();
  }
}
