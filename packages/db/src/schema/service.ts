import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 服务进程占用（web / admin 自身）。
 *
 * 与 `gateway_metrics` 不同，这里**只保留每个服务的最新一行**（service 唯一）：
 * 它回答的是「这个进程现在占了多少 CPU / 内存」，属于当前水位而非时间序列。
 * 因此无需保留策略，也不会随时间增长。
 *
 * 由 `@cncopy/observability` 的采样循环同机直写（web / admin 各自写自己那行）。
 */
export const serviceMetrics = sqliteTable('service_metrics', {
  id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
  /** 服务标识：web / admin。 */
  service: text('service').notNull().unique(),
  /** 进程 PID。 */
  pid: integer('pid', { mode: 'number' }),
  /** 进程 CPU 占用率 0-100（按核心数归一；NULL=首采未完成）。 */
  cpu_percent: real('cpu_percent'),
  /** 进程常驻内存 RSS 字节数。 */
  memory_bytes: integer('memory_bytes', { mode: 'number' }),
  /** V8 堆已用字节数。 */
  heap_used_bytes: integer('heap_used_bytes', { mode: 'number' }),
  /** V8 堆总字节数。 */
  heap_total_bytes: integer('heap_total_bytes', { mode: 'number' }),
  /** 事件循环延迟均值（毫秒）；同步查询阻塞事件循环时升高。 */
  eventloop_lag_ms: real('eventloop_lag_ms'),
  /** 进程运行时长（秒）。 */
  uptime_seconds: integer('uptime_seconds', { mode: 'number' }),
  /** 最近一次上报时间。 */
  reported_at: integer('reported_at', { mode: 'timestamp' }).notNull(),
});
