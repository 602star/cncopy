import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 管理员会话追踪表（V2）。
 *
 * 现有 HMAC 无状态会话之上叠加「会话可查询 / 可撤销」：登录成功写入一行，
 * 校验签名后仍需查 sid 是否被 revoked 或过期，从而支持「退出所有其他会话」。
 */
export const adminSessions = sqliteTable(
  'admin_sessions',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    sid_hash: text('sid_hash').notNull().unique(),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
    expires_at: integer('expires_at', { mode: 'timestamp' }).notNull(),
    last_seen_at: integer('last_seen_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
    ip_hash: text('ip_hash'),
    user_agent: text('user_agent'),
    revoked_at: integer('revoked_at', { mode: 'timestamp' }),
  },
  (table) => [
    index('admin_sessions_expires_idx').on(table.expires_at),
    index('admin_sessions_revoked_idx').on(table.revoked_at),
  ],
);
