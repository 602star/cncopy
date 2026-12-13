import { and, createDb, eq, inArray, projects, syncJobs, writeSystemLog } from '@cncopy/db';
import { getPool } from './db';

type SyncResult = Awaited<ReturnType<typeof import('@cncopy/github-sync').syncProject>>;

/**
 * 异步同步执行器（模块 A「补法 1」）。
 *
 * 手动同步不再在 HTTP 请求内同步阻塞执行，而是：
 *   1. enqueueSyncJob 插入一条 pending 的 sync_jobs 记录，立即返回 job_id；
 *   2. route 在返回前 fire-and-forget 调用 runSyncJob(s)；
 *   3. 前端轮询 GET /api/sync/jobs/{id} 直到终态。
 *
 * 并发说明：better-sqlite3 为单连接，syncProject 内部串行 SQL，实际不会并发写。
 * 多实例部署时，enqueue 的「复用进行中任务」可避免重复同步同一项目。
 */

const RUNNING_STALE_MS = 30 * 60 * 1000; // running 超过 30min 视为僵尸任务

type JobStatus = 'pending' | 'running' | 'ok' | 'not_modified' | 'error';

/**
 * 插入一条 pending 任务；若该项目已有 pending / 未超时的 running 任务则复用。
 * 返回 job id。
 */
export async function enqueueSyncJob(projectId: number, trigger: 'manual' | 'auto'): Promise<number> {
  const db = createDb(getPool());

  const active = await db
    .select({ id: syncJobs.id, status: syncJobs.status, started_at: syncJobs.started_at })
    .from(syncJobs)
    .where(and(eq(syncJobs.project_id, projectId), inArray(syncJobs.status, ['pending', 'running'])))
    .limit(1);

  const existing = active[0];
  if (existing) {
    if (existing.status === 'pending') return existing.id;
    // running：未超时则复用，超时则视为僵尸并复位为 error。
    const started = existing.started_at?.getTime() ?? Date.now();
    if (Date.now() - started <= RUNNING_STALE_MS) return existing.id;
    await db
      .update(syncJobs)
      .set({ status: 'error', finished_at: new Date(), error: 'stale running job reset' })
      .where(eq(syncJobs.id, existing.id));
  }

  const inserted = await db
    .insert(syncJobs)
    .values({ project_id: projectId, trigger })
    .returning({ id: syncJobs.id });
  return inserted[0]!.id;
}

function finalStatus(result: SyncResult): JobStatus {
  if (result.kind === 'ok') return 'ok';
  if (result.kind === 'not_modified') return 'not_modified';
  return 'error';
}

/** 执行单个任务：跑 syncProject、更新任务状态、按「有变更才写详情」落运行日志。 */
export async function runSyncJob(jobId: number): Promise<void> {
  const db = createDb(getPool());

  const jobRows = await db.select().from(syncJobs).where(eq(syncJobs.id, jobId)).limit(1);
  const job = jobRows[0];
  if (!job) return;

  await db
    .update(syncJobs)
    .set({ status: 'running', started_at: new Date(), error: null })
    .where(eq(syncJobs.id, jobId));

  const projectRows = await db.select().from(projects).where(eq(projects.id, job.project_id)).limit(1);
  const project = projectRows[0];
  if (!project) {
    await db
      .update(syncJobs)
      .set({ status: 'error', finished_at: new Date(), error: 'project not found' })
      .where(eq(syncJobs.id, jobId));
    return;
  }

  const { syncProject } = await import('@cncopy/github-sync');
  const result = await syncProject(db, project);
  const status = finalStatus(result);

  await db
    .update(syncJobs)
    .set({
      status,
      finished_at: new Date(),
      result: result as unknown as Record<string, unknown>,
      error: result.kind === 'error' ? result.message : null,
    })
    .where(eq(syncJobs.id, jobId));

  // 有变更才写 info 详情；无变更（304 或 ETag 变化但无实质写入）不写；失败写 error。
  if (result.kind === 'ok' && (result.writes > 0 || result.removed > 0 || result.suspectedRemoved > 0)) {
    await writeSystemLog(db, {
      service: 'github-sync',
      level: 'info',
      message: `manual sync ok: ${project.key}`,
      context: {
        project_id: project.id,
        project_key: project.key,
        trigger: 'manual',
        releases: result.releases,
        writes: result.writes,
        removed: result.removed,
        suspected_removed: result.suspectedRemoved,
        duration_ms: result.durationMs,
      },
    });
  } else if (result.kind === 'error') {
    await writeSystemLog(db, {
      service: 'github-sync',
      level: 'error',
      message: `manual sync error: ${project.key}`,
      context: {
        project_id: project.id,
        project_key: project.key,
        trigger: 'manual',
        message: result.message,
        duration_ms: result.durationMs,
      },
    });
  }
}

/** 串行执行多个任务（批量同步），避免并发触发上游限流。 */
export async function runSyncJobsSequentially(jobIds: number[]): Promise<void> {
  for (const id of jobIds) {
    try {
      await runSyncJob(id);
    } catch {
      // 单个失败不阻断其余任务；错误已由 syncProject 落库 last_error 与 job.error。
    }
  }
}

/**
 * 自动同步间隔变更后，重排所有「已成功同步」的 ACTIVE 项目的 next_sync_at，
 * 使新间隔立即生效；失败项目保留其退避时间（不覆盖）。
 */
export async function rescheduleProjects(intervalHours: number): Promise<void> {
  const db = createDb(getPool());
  const intervalMs = intervalHours * 60 * 60 * 1000;
  const rows = await db
    .select({ id: projects.id, last_sync_at: projects.last_sync_at, sync_status: projects.sync_status })
    .from(projects)
    .where(eq(projects.status, 'ACTIVE'));

  for (const p of rows) {
    if (p.sync_status === 'error') continue; // 失败项目保留退避
    const next = p.last_sync_at ? new Date(p.last_sync_at.getTime() + intervalMs) : new Date();
    await db
      .update(projects)
      .set({ next_sync_at: next })
      .where(eq(projects.id, p.id));
  }
}
