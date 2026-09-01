import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRateLimitStore } from './rate-limit-store';

test('MemoryRateLimitStore: 固定窗口达上限后拒绝并给出 Retry-After', () => {
  const store = new MemoryRateLimitStore();
  const now = 1_000_000;
  for (let i = 0; i < 3; i += 1) {
    assert.equal(store.hit('k', 3, 60_000, now + i).allowed, true);
  }
  const blocked = store.hit('k', 3, 60_000, now + 4);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
});

test('MemoryRateLimitStore: 新窗口重置计数', () => {
  const store = new MemoryRateLimitStore();
  const now = 1_000_000;
  store.hit('k', 1, 10_000, now);
  assert.equal(store.hit('k', 1, 10_000, now + 1).allowed, false);
  assert.equal(store.hit('k', 1, 10_000, now + 10_001).allowed, true);
});

test('MemoryRateLimitStore: 过期键在新窗口被重置而非累积', () => {
  const store = new MemoryRateLimitStore();
  const now = 1_000_000;
  for (let i = 0; i < 50; i += 1) {
    store.hit(`old:${i}`, 1, 60_000, now - 120_000);
  }
  assert.equal(store.size, 50);
  const d = store.hit('old:0', 1, 60_000, now);
  assert.equal(d.allowed, true);
});

test('MemoryRateLimitStore: reset 清空单个或全部', () => {
  const store = new MemoryRateLimitStore();
  const now = Date.now();
  store.hit('a', 5, 60_000, now);
  store.hit('b', 5, 60_000, now);
  assert.equal(store.size, 2);
  store.reset('a');
  assert.equal(store.size, 1);
  store.reset();
  assert.equal(store.size, 0);
});
