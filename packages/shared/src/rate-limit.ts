/**
 * 固定窗口限流纯逻辑(依据 V1_IMPLEMENTATION_PLAN.md §21.5)。
 *
 * 纯函数便于单测;实际存储(内存 / Redis)由调用方注入。
 */

export interface FixedWindowState {
  count: number;
  windowStart: number;
}

export interface FixedWindowDecision {
  allowed: boolean;
  state: FixedWindowState;
  /** 被拒时,距离窗口重置的剩余毫秒数,供 Retry-After。 */
  retryAfterMs: number;
}

export const RATE_LIMITED_RETRY_AFTER_MS = 60_000;

/**
 * 固定窗口计数:now 落在同一窗口内则累计,否则开启新窗口。
 * 达到 limit 即拒绝;拒绝不消耗额度(只累计成功通过的次数)。
 */
export function allowFixedWindow(
  state: FixedWindowState | undefined,
  now: number,
  limit: number,
  windowMs: number,
): FixedWindowDecision {
  const sameWindow = state !== undefined && now - state.windowStart < windowMs;
  const count = sameWindow ? state.count : 0;
  const windowStart = sameWindow ? state.windowStart : now;

  if (count >= limit) {
    return { allowed: false, state: { count, windowStart }, retryAfterMs: windowStart + windowMs - now };
  }
  return { allowed: true, state: { count: count + 1, windowStart }, retryAfterMs: 0 };
}

/**
 * 清理已过期(窗口已结束)的限流键,防止进程内存储无界增长。
 * 返回删除的键数量。Map 遍历中删除是安全的。
 */
export function expireRateLimitKeys(
  map: Map<string, FixedWindowState>,
  now: number,
  windowMs: number,
): number {
  let removed = 0;
  for (const [key, state] of map) {
    if (now - state.windowStart >= windowMs) {
      map.delete(key);
      removed++;
    }
  }
  return removed;
}
