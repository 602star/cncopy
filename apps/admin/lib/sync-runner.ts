import { createDb, eq, projects } from '@cncopy/db';
import { getPool } from './db';
import { enqueue, runJob, scanAndDrain } from '@cncopy/github-sync';

export async function enqueueSyncJob(projectId: number, trigger: 'manual' | 'auto') {
  return enqueue(createDb(getPool()), projectId, trigger);
}
export function runSyncJob(id: number) {
  return runJob(createDb(getPool()), id);
}
export async function runSyncJobsSequentially(ids: number[]) {
  for (const id of ids) await runSyncJob(id);
}

export function startSyncScheduler() {
  const state = globalThis as typeof globalThis & { __cncopySyncTimer?: NodeJS.Timeout };
  if (state.__cncopySyncTimer) return;
  let busy = false;
  async function scan() {
    if (busy) return;
    busy = true;
    try {
      await scanAndDrain(createDb(getPool()), 60);
    } catch (error) {
      console.error('github-sync scan failed', error);
    } finally {
      busy = false;
    }
  }
  state.__cncopySyncTimer = setInterval(() => void scan(), 60000);
  state.__cncopySyncTimer.unref();
  setTimeout(() => void scan(), 15000).unref();
}

/**
 * 自动同步间隔变更后，重排所有「已成功同步」的 ACTIVE 项目的 next_sync_at，
 * 使新间隔立即生效；失败项目保留其退避时间（不覆盖）。
 */
export async function rescheduleProjects(intervalHours: number): Promise<void> {
  const db = createDb(getPool());
  const intervalMs = intervalHours * 60 * 60 * 1000;
  const rows = await db
    .select({
      id: projects.id,
      last_sync_at: projects.last_sync_at,
      sync_status: projects.sync_status,
    })
    .from(projects)
    .where(eq(projects.status, 'ACTIVE'));

  for (const p of rows) {
    if (p.sync_status === 'error') continue; // 失败项目保留退避
    const next = p.last_sync_at ? new Date(p.last_sync_at.getTime() + intervalMs) : new Date();
    await db.update(projects).set({ next_sync_at: next }).where(eq(projects.id, p.id));
  }
}
