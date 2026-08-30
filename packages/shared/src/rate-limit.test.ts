import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowFixedWindow, expireRateLimitKeys, RATE_LIMITED_RETRY_AFTER_MS, type FixedWindowState } from './rate-limit';

test('allowFixedWindow: allows up to limit then blocks', () => {
  const t0 = 1_000_000;
  let state;
  let allowed = 0;
  for (let i = 0; i < 10; i += 1) {
    const d = allowFixedWindow(state, t0 + i, 3, 10_000);
    state = d.state;
    if (d.allowed) allowed += 1;
  }
  assert.equal(allowed, 3);
});

test('allowFixedWindow: new window resets', () => {
  const t0 = 1_000_000;
  const state = allowFixedWindow(undefined, t0, 1, 10_000).state; // count=1
  const blocked = allowFixedWindow(state, t0 + 1, 1, 10_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  // 窗口过去后重开
  const after = allowFixedWindow(state, t0 + 10_001, 1, 10_000);
  assert.equal(after.allowed, true);
  assert.equal(after.state.count, 1);
});

test('RATE_LIMITED_RETRY_AFTER_MS constant', () => {
  assert.equal(RATE_LIMITED_RETRY_AFTER_MS, 60_000);
});

test('expireRateLimitKeys: removes expired, keeps fresh', () => {
  const now = 1_000_000;
  const map = new Map<string, FixedWindowState>([
    ['expired', { count: 1, windowStart: now - 60_000 }],
    ['fresh', { count: 1, windowStart: now }],
    ['boundary', { count: 1, windowStart: now - 59_999 }],
  ]);
  const removed = expireRateLimitKeys(map, now, 60_000);
  assert.equal(removed, 1);
  assert.ok(!map.has('expired'));
  assert.ok(map.has('fresh'));
  assert.ok(map.has('boundary'));
});
