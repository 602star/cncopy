import { allowFixedWindow, expireRateLimitKeys, type FixedWindowState } from '@cncopy/shared';

/**
 * 进程内固定窗口限流存储(依据 §21.5)。
 * 单进程部署下有效;多实例需替换为 Redis 等共享存储(生产注意)。
 *
 * 有界 Map:摊销式清扫过期键 + 超上限淘汰最旧,避免长期运行内存泄漏。
 */

const RATE_LIMIT_MAX_KEYS = 10_000;
const SWEEP_INTERVAL = 1_000; // 每 1000 次调用摊销清扫一次

const g = globalThis as unknown as {
  __cncopyRateLimit?: Map<string, FixedWindowState>;
  __cncopyRateLimitCalls?: number;
};

function store(): Map<string, FixedWindowState> {
  if (!g.__cncopyRateLimit) g.__cncopyRateLimit = new Map();
  return g.__cncopyRateLimit;
}

/** 当前限流键数量（供可观测性 gauge 上报）。 */
export function rateLimitKeyCount(): number {
  return store().size;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): RateLimitResult {
  const map = store();

  // 摊销式清扫:每 SWEEP_INTERVAL 次调用清理一次已过期键。
  const calls = (g.__cncopyRateLimitCalls ?? 0) + 1;
  g.__cncopyRateLimitCalls = calls;
  if (calls % SWEEP_INTERVAL === 0) {
    expireRateLimitKeys(map, now, windowMs);
  }

  const decision = allowFixedWindow(map.get(key), now, limit, windowMs);
  map.set(key, decision.state);

  // 有界:超上限先清扫过期,仍超限则淘汰最旧(JS Map 按插入序)。
  if (map.size > RATE_LIMIT_MAX_KEYS) {
    expireRateLimitKeys(map, now, windowMs);
    while (map.size > RATE_LIMIT_MAX_KEYS) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  return { allowed: decision.allowed, retryAfterMs: decision.retryAfterMs };
}
