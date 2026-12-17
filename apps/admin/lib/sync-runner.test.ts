import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// 用 :memory: 单例池，与 settings.test.ts / release-upload.test.ts 一致。
process.env.DATABASE_URL = 'file::memory:';

import { createDb, eq, syncJobs } from '@cncopy/db';
import { getPool } from './db';
import { enqueueSyncJob } from './sync-runner';

/**
 * 同步任务编排层（enqueueSyncJob）单元测试。
 *
 * 只覆盖「入队复用 / running 僵尸复位」的纯 DB 状态机逻辑，不触达
 * syncProject 的 GitHub 拉取链路（该链路由 @cncopy/github-sync 的
 * github.test.ts / plan.test.ts 覆盖）。避免 E2E 依赖真实 GitHub 导致 flaky。
 */

function ensureTables(pool: ReturnType<typeof getPool>): void {
  pool
    .prepare(
      `CREATE TABLE IF NOT EXISTS sync_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        trigger TEXT NOT NULL DEFAULT 'manual',
        status TEXT NOT NULL DEFAULT 'pending',
        lease_until INTEGER, started_at INTEGER,
        finished_at INTEGER,
        result TEXT,
        error TEXT,
        created_at INTEGER NOT NULL
      )`,
    )
    .run();
}

beforeEach(() => {
  const pool = getPool();
  ensureTables(pool);
  pool.prepare(`DELETE FROM sync_jobs`).run();
});

test('enqueueSyncJob: 无进行中任务时新建 pending 任务', async () => {
  const id = await enqueueSyncJob(1, 'manual');
  const db = createDb(getPool());
  const rows = await db.select().from(syncJobs).where(eq(syncJobs.id, id));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.project_id, 1);
  assert.equal(rows[0]!.status, 'pending');
  assert.equal(rows[0]!.trigger, 'manual');
});

test('enqueueSyncJob: 已有 pending 任务时复用，不重复入队', async () => {
  const first = await enqueueSyncJob(2, 'manual');
  const second = await enqueueSyncJob(2, 'manual');

  assert.equal(first, second);

  const db = createDb(getPool());
  const rows = await db.select().from(syncJobs).where(eq(syncJobs.project_id, 2));
  assert.equal(rows.length, 1);
});

test('enqueueSyncJob: 未超时的 running 任务复用', async () => {
  const db = createDb(getPool());
  const inserted = await db
    .insert(syncJobs)
    .values({ project_id: 3, status: 'running', started_at: new Date() })
    .returning({ id: syncJobs.id });
  const runningId = inserted[0]!.id;

  const reused = await enqueueSyncJob(3, 'manual');
  assert.equal(reused, runningId);

  // 仍只有一条 running，未被新建
  const rows = await db.select().from(syncJobs).where(eq(syncJobs.project_id, 3));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.status, 'running');
});

test('enqueueSyncJob: 超时 running 任务复位为 error 后新建', async () => {
  const db = createDb(getPool());
  const stale = new Date(Date.now() - 31 * 60 * 1000); // 31 分钟前，超过 30min 阈值
  const inserted = await db
    .insert(syncJobs)
    .values({ project_id: 4, status: 'running', started_at: stale })
    .returning({ id: syncJobs.id });
  const staleId = inserted[0]!.id;

  const newId = await enqueueSyncJob(4, 'manual');
  assert.notEqual(newId, staleId);

  const rows = await db
    .select()
    .from(syncJobs)
    .where(eq(syncJobs.project_id, 4));

  // 旧任务被复位为 error，新任务为 pending
  const staleRow = rows.find((r) => r.id === staleId);
  const newRow = rows.find((r) => r.id === newId);
  assert.equal(staleRow?.status, 'error');
  assert.equal(staleRow?.error, 'stale running job reset');
  assert.equal(newRow?.status, 'pending');
});

test('enqueueSyncJob: 不同项目互不干扰', async () => {
  const a = await enqueueSyncJob(10, 'manual');
  const b = await enqueueSyncJob(11, 'manual');

  assert.notEqual(a, b);

  const db = createDb(getPool());
  const rows = await db.select().from(syncJobs);
  assert.equal(rows.length, 2);
});
