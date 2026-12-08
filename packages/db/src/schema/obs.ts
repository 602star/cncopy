import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 后台采集/维护任务心跳表（设计基线 §6.2）：
 * 持久化记录每次任务的开始、成功、失败时间与连续失败次数，
 * 供后台按 timeout > failed > stale > running > healthy 状态机展示，
 * 避免“任务早已停止却仍显示绿色正常”。
 */
export const obsJobHeartbeats = sqliteTable('obs_job_heartbeats', {
  job_key: text('job_key').primaryKey(),
  last_status: text('last_status').notNull().default('unknown'),
  last_started_at: integer('last_started_at', { mode: 'timestamp' }),
  last_finished_at: integer('last_finished_at', { mode: 'timestamp' }),
  last_success_at: integer('last_success_at', { mode: 'timestamp' }),
  last_failure_at: integer('last_failure_at', { mode: 'timestamp' }),
  failure_streak: integer('failure_streak', { mode: 'number' }).notNull().default(0),
  expected_interval_sec: integer('expected_interval_sec', { mode: 'number' }).notNull().default(300),
  max_runtime_sec: integer('max_runtime_sec', { mode: 'number' }).notNull().default(120),
  last_duration_ms: integer('last_duration_ms', { mode: 'number' }),
  last_error: text('last_error'),
  updated_at: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 持久化告警状态表（设计基线 §8.1）：
 * 取代内存 Map 去抖，容器重启后仍保留冷却记录，并支持从 firing -> resolved 自动发恢复通知。
 */
export const obsAlertStates = sqliteTable('obs_alert_states', {
  fingerprint: text('fingerprint').primaryKey(),
  status: text('status').notNull().default('firing'),
  severity: text('severity').notNull().default('warning'),
  summary: text('summary').notNull(),
  messages_json: text('messages_json').notNull().default('[]'),
  first_fired_at: integer('first_fired_at', { mode: 'timestamp' }).notNull(),
  last_fired_at: integer('last_fired_at', { mode: 'timestamp' }).notNull(),
  last_notified_at: integer('last_notified_at', { mode: 'timestamp' }),
  resolved_at: integer('resolved_at', { mode: 'timestamp' }),
  dedupe_count: integer('dedupe_count', { mode: 'number' }).notNull().default(1),
  updated_at: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
});
