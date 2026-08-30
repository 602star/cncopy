import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLocked, recordLoginFailure, recordLoginSuccess, resetThrottle } from './login-throttle';

test('低于阈值不锁定', () => {
  resetThrottle();
  assert.equal(recordLoginFailure('1.1.1.1', 3, 60_000), false);
  assert.equal(recordLoginFailure('1.1.1.1', 3, 60_000), false);
  assert.equal(checkLocked('1.1.1.1'), null);
});

test('达到阈值触发锁定', () => {
  resetThrottle();
  recordLoginFailure('2.2.2.2', 3, 60_000);
  recordLoginFailure('2.2.2.2', 3, 60_000);
  assert.equal(recordLoginFailure('2.2.2.2', 3, 60_000), true);
  const retry = checkLocked('2.2.2.2');
  assert.ok(retry !== null && retry > 0);
});

test('锁定到期后自动解锁', async () => {
  resetThrottle();
  // 1 次失败即锁定，锁定时长 80ms。
  recordLoginFailure('3.3.3.3', 1, 80);
  assert.ok(checkLocked('3.3.3.3') !== null);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(checkLocked('3.3.3.3'), null);
});

test('成功登录清空计数', () => {
  resetThrottle();
  recordLoginFailure('4.4.4.4', 2, 60_000);
  recordLoginSuccess('4.4.4.4');
  assert.equal(checkLocked('4.4.4.4'), null);
  // 计数已清空，重新失败应从 1 开始，不会立即锁定。
  assert.equal(recordLoginFailure('4.4.4.4', 2, 60_000), false);
});
