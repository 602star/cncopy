import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 系统级在线配置键值表（V2）。
 *
 * 用于承载「登录锁定阈值 / 会话 TTL / 备份调度 / 告警 Webhook / 审计留存」
 * 等需要在线调整、不再写死于代码或环境变量的配置。
 */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updated_at: integer('updated_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});
