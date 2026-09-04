import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 同步任务表：把「手动同步」从同步阻塞改为异步任务 + 前端轮询。
 *
 * - 手动同步（admin 触发）插入 pending 任务后立即返回 job_id，由后台
 *   串行执行器跑 syncProject，期间前端轮询 status 直至终态（ok /
 *   not_modified / error）。
 * - 与 system_logs 区分：sync_jobs 记录「任务状态机」，system_logs 记录
 *   「运行时事件」（两者互补）。
 */
export type SyncJobTrigger = 'manual' | 'auto';
export type SyncJobStatus = 'pending' | 'running' | 'ok' | 'not_modified' | 'error';

export const syncJobs = sqliteTable(
  'sync_jobs',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    project_id: integer('project_id', { mode: 'number' }).notNull(),
    trigger: text('trigger').$type<SyncJobTrigger>().notNull().default('manual'),
    status: text('status').$type<SyncJobStatus>().notNull().default('pending'),
    started_at: integer('started_at', { mode: 'timestamp' }),
    finished_at: integer('finished_at', { mode: 'timestamp' }),
    /** syncProject 的统计结果（JSON）。 */
    result: text('result', { mode: 'json' }).$type<Record<string, unknown>>(),
    error: text('error'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    index('sync_jobs_project_idx').on(table.project_id),
    index('sync_jobs_status_idx').on(table.status),
    index('sync_jobs_created_idx').on(table.created_at),
  ],
);
