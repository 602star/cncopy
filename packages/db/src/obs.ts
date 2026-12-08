import { desc, eq } from 'drizzle-orm';
import type { Db } from './client';
import { obsJobHeartbeats } from './schema';

export type HeartbeatDisplayStatus =
  | 'timeout'
  | 'failed'
  | 'stale'
  | 'running'
  | 'healthy'
  | 'unknown';

export interface JobHeartbeatView {
  job_key: string;
  raw_status: string;
  display_status: HeartbeatDisplayStatus;
  stale: boolean;
  last_started_at: string | null;
  last_finished_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  failure_streak: number;
  expected_interval_sec: number;
  max_runtime_sec: number;
  last_duration_ms: number | null;
  last_error: string | null;
  updated_at: string;
}

/**
 * 严格心跳状态机（设计基线 §6.2）：
 * 优先级 timeout > failed > stale > running > healthy > unknown。
 * 最近一次完成失败绝不会因为历史曾成功过而显示 healthy。
 */
export function evaluateHeartbeatStatus(
  row: {
    last_status: string;
    last_started_at: Date | null;
    last_finished_at: Date | null;
    last_success_at: Date | null;
    expected_interval_sec: number;
    max_runtime_sec: number;
  },
  nowMs: number = Date.now(),
): { displayStatus: HeartbeatDisplayStatus; stale: boolean } {
  const startedMs = row.last_started_at?.getTime() ?? null;
  const finishedMs = row.last_finished_at?.getTime() ?? null;
  const successMs = row.last_success_at?.getTime() ?? null;

  const isRunning =
    row.last_status === 'running' && startedMs !== null && (finishedMs === null || startedMs > finishedMs);

  // 1. timeout：已开始运行且超过最大允许运行时间
  if (isRunning && nowMs - startedMs > row.max_runtime_sec * 1000) {
    return { displayStatus: 'timeout', stale: true };
  }

  // 判断是否超期（超过 2.5 倍预期周期无有效完成）
  const staleThresholdMs = Math.max(row.expected_interval_sec * 2.5 * 1000, 120_000);
  const lastActivityMs = finishedMs ?? successMs ?? startedMs;
  const isStale = lastActivityMs !== null && nowMs - lastActivityMs > staleThresholdMs;

  // 2. failed：最近一次完成失败
  if (row.last_status === 'error' || row.last_status === 'failed') {
    return { displayStatus: 'failed', stale: isStale };
  }

  // 3. running（未超时）
  if (isRunning) {
    return { displayStatus: 'running', stale: false };
  }

  // 4. stale：长期无有效心跳
  if (isStale) {
    return { displayStatus: 'stale', stale: true };
  }

  // 5. healthy
  if (row.last_status === 'ok' && successMs !== null) {
    return { displayStatus: 'healthy', stale: false };
  }

  return { displayStatus: 'unknown', stale: false };
}

export async function recordJobStart(
  db: Db,
  jobKey: string,
  opts?: { expectedIntervalSec?: number; maxRuntimeSec?: number },
): Promise<void> {
  const now = new Date();
  const expected = opts?.expectedIntervalSec ?? 300;
  const maxRuntime = opts?.maxRuntimeSec ?? 120;
  try {
    await db
      .insert(obsJobHeartbeats)
      .values({
        job_key: jobKey,
        last_status: 'running',
        last_started_at: now,
        expected_interval_sec: expected,
        max_runtime_sec: maxRuntime,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: obsJobHeartbeats.job_key,
        set: {
          last_status: 'running',
          last_started_at: now,
          expected_interval_sec: expected,
          max_runtime_sec: maxRuntime,
          updated_at: now,
        },
      });
  } catch {
    // best-effort（兼容未建表的内存测试库）
  }
}

export async function recordJobFinish(
  db: Db,
  jobKey: string,
  ok: boolean,
  durationMs: number,
  error?: string | null,
): Promise<void> {
  const now = new Date();
  try {
    const existing = await db
      .select({ failure_streak: obsJobHeartbeats.failure_streak })
      .from(obsJobHeartbeats)
      .where(eq(obsJobHeartbeats.job_key, jobKey))
      .limit(1);
    const prevStreak = existing[0]?.failure_streak ?? 0;

    await db
      .insert(obsJobHeartbeats)
      .values({
        job_key: jobKey,
        last_status: ok ? 'ok' : 'error',
        last_finished_at: now,
        last_success_at: ok ? now : null,
        last_failure_at: ok ? null : now,
        failure_streak: ok ? 0 : prevStreak + 1,
        last_duration_ms: Math.max(0, Math.round(durationMs)),
        last_error: ok ? null : (error ?? 'unknown error').slice(0, 500),
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: obsJobHeartbeats.job_key,
        set: ok
          ? {
              last_status: 'ok',
              last_finished_at: now,
              last_success_at: now,
              failure_streak: 0,
              last_duration_ms: Math.max(0, Math.round(durationMs)),
              last_error: null,
              updated_at: now,
            }
          : {
              last_status: 'error',
              last_finished_at: now,
              last_failure_at: now,
              failure_streak: prevStreak + 1,
              last_duration_ms: Math.max(0, Math.round(durationMs)),
              last_error: (error ?? 'unknown error').slice(0, 500),
              updated_at: now,
            },
      });
  } catch {
    // best-effort
  }
}

export async function listJobHeartbeats(db: Db, nowMs: number = Date.now()): Promise<JobHeartbeatView[]> {
  try {
    const rows = await db
      .select()
      .from(obsJobHeartbeats)
      .orderBy(desc(obsJobHeartbeats.updated_at));
    return rows.map((r) => {
      const { displayStatus, stale } = evaluateHeartbeatStatus(r, nowMs);
      return {
        job_key: r.job_key,
        raw_status: r.last_status,
        display_status: displayStatus,
        stale,
        last_started_at: r.last_started_at?.toISOString() ?? null,
        last_finished_at: r.last_finished_at?.toISOString() ?? null,
        last_success_at: r.last_success_at?.toISOString() ?? null,
        last_failure_at: r.last_failure_at?.toISOString() ?? null,
        failure_streak: r.failure_streak,
        expected_interval_sec: r.expected_interval_sec,
        max_runtime_sec: r.max_runtime_sec,
        last_duration_ms: r.last_duration_ms ?? null,
        last_error: r.last_error ?? null,
        updated_at: r.updated_at.toISOString(),
      };
    });
  } catch {
    return [];
  }
}
