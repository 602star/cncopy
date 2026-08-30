import { beforeEach, describe, expect, it } from 'vitest';
import { checkRateLimit } from './rate-limit';

const g = globalThis as unknown as {
  __cncopyRateLimit?: Map<string, { count: number; windowStart: number }>;
  __cncopyRateLimitCalls?: number;
};

beforeEach(() => {
  g.__cncopyRateLimit = new Map();
  g.__cncopyRateLimitCalls = 0;
});

describe('checkRateLimit', () => {
  it('固定窗口:达上限后拒绝并给出 Retry-After', () => {
    const now = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(checkRateLimit('k', 3, 60_000, now + i).allowed).toBe(true);
    }
    const blocked = checkRateLimit('k', 3, 60_000, now + 4);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it('摊销清扫:清理已过期键,当前窗口计数不受影响', () => {
    const now = 1_000_000;
    // 制造 50 个已过期键(120s 前)。
    for (let i = 0; i < 50; i += 1) {
      checkRateLimit(`old:${i}`, 1, 60_000, now - 120_000);
    }
    expect(g.__cncopyRateLimit!.size).toBe(50);

    // 将调用计数拨到即将触发清扫的临界点(SWEEP_INTERVAL - 1 = 999)。
    g.__cncopyRateLimitCalls = 999;
    checkRateLimit('fresh', 5, 60_000, now);

    // 过期键被清除,只保留新键。
    expect(g.__cncopyRateLimit!.size).toBe(1);
    expect(g.__cncopyRateLimit!.has('fresh')).toBe(true);
  });
});
