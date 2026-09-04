'use client';

import { apiGet } from '@/lib/api-client';

/** 同步任务（与 GET /api/sync/jobs 返回结构一致）。 */
export interface SyncJob {
  id: number;
  project_id: number;
  trigger: string;
  status: 'pending' | 'running' | 'ok' | 'not_modified' | 'error';
  started_at: string | null;
  finished_at: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
}

const TERMINAL = new Set(['ok', 'not_modified', 'error']);

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 轮询单个任务直到终态或超时（默认 2 分钟）。 */
export async function pollJobUntilDone(jobId: number, timeoutMs = 120_000): Promise<SyncJob> {
  const start = Date.now();
  let last: SyncJob | null = null;
  while (Date.now() - start <= timeoutMs) {
    last = await apiGet<SyncJob>(`/api/sync/jobs/${jobId}`, { toast: false });
    if (TERMINAL.has(last.status)) return last;
    await sleep(1000);
  }
  return last ?? (await apiGet<SyncJob>(`/api/sync/jobs/${jobId}`, { toast: false }));
}

/** 轮询多个任务直到全部终态或超时（默认 5 分钟）。 */
export async function pollJobsUntilDone(jobIds: number[], timeoutMs = 300_000): Promise<SyncJob[]> {
  const start = Date.now();
  while (Date.now() - start <= timeoutMs) {
    const res = await apiGet<{ jobs: SyncJob[] }>(`/api/sync/jobs?ids=${jobIds.join(',')}`, { toast: false });
    if (res.jobs.length > 0 && res.jobs.every((j) => TERMINAL.has(j.status))) return res.jobs;
    await sleep(2000);
  }
  const res = await apiGet<{ jobs: SyncJob[] }>(`/api/sync/jobs?ids=${jobIds.join(',')}`, { toast: false });
  return res.jobs;
}
