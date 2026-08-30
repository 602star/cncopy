import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 系统运行日志表（G8：后台内嵌日志查看）。
 *
 * 与 audit_logs 区分：audit_logs 记录「谁改了什么」（操作审计），
 * system_logs 记录「运行时发生了什么」（服务/worker 的运行事件）。
 *
 * 写入原则（best-effort，见 src/logs.ts）：
 *  - 只记录关键运行事件（同步结果、维护任务、备份、健康检查等），
 *    不记录高频请求路径，避免日志表膨胀；
 *  - context 为 JSON，禁止落敏感字段（Token / 密码 / 完整兑换码）。
 */
export const systemLogs = sqliteTable(
  'system_logs',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    level: text('level').notNull().default('info'),
    /** 服务标识：admin / web / github-sync / maintenance 等。 */
    service: text('service').notNull(),
    message: text('message').notNull(),
    context: text('context', { mode: 'json' }).$type<Record<string, unknown>>(),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    index('system_logs_created_idx').on(table.created_at),
    index('system_logs_level_idx').on(table.level),
    index('system_logs_service_idx').on(table.service),
  ],
);
