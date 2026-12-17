import { sql } from 'drizzle-orm';
import { uniqueIndex, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 手动与自动同步共用的持久化任务队列，每项目最多一条待执行或执行中任务。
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
    lease_until: integer('lease_until', { mode: 'timestamp' }),
    started_at: integer('started_at', { mode: 'timestamp' }),
    finished_at: integer('finished_at', { mode: 'timestamp' }),
    /** syncProject 的统计结果（JSON）。 */
    result: text('result', { mode: 'json' }).$type<Record<string, unknown>>(),
    error: text('error'),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('sync_one_active')
      .on(table.project_id)
      .where(sql`status IN ('pending','running')`),
    index('sync_jobs_project_idx').on(table.project_id),
    index('sync_jobs_status_idx').on(table.status),
    index('sync_jobs_created_idx').on(table.created_at),
  ],
);

export const releaseChecks = sqliteTable('release_checks', {
  url: text('url').primaryKey(),
  status: text('status').$type<'ok' | 'unknown' | 'dead'>().notNull(),
  checked_at: integer('checked_at').notNull(),
  last_ok: integer('last_ok'),
  retries: integer('retries').notNull().default(0),
  next_at: integer('next_at').notNull(),
  lease_until: integer('lease_until'),
});
export const syncClocks = sqliteTable('sync_clocks', {
  key: text('key').primaryKey(),
  until: integer('until').notNull(),
});

// 每次公开发布为站点排队，网络请求由调度器在同步事务外消费。
export const indexSubmissions = sqliteTable(
  'index_submissions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    site_id: integer('site_id').notNull(),
    release_id: integer('release_id').notNull(),
    next_at: integer('next_at').notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [
    uniqueIndex('index_submission_target').on(t.site_id, t.release_id),
    index('index_submission_due').on(t.next_at, t.id),
  ],
);
