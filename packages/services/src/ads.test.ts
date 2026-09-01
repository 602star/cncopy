import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyDevice, matchesDeviceRule, matchesPageRule, pickWeighted } from './ads';

test('classifyDevice detects mobile vs desktop UA', () => {
  assert.equal(classifyDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 16_0) AppleWebKit/605'), 'mobile');
  assert.equal(classifyDevice('Mozilla/5.0 (Linux; Android 13) Chrome/120'), 'mobile');
  assert.equal(classifyDevice('Mozilla/5.0 (iPad; CPU OS 16_0)'), 'mobile');
  assert.equal(classifyDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120'), 'desktop');
  assert.equal(classifyDevice('curl/8.0'), 'desktop');
});

test('matchesDeviceRule: empty/all/comma/case/space', () => {
  const mobile = 'Mozilla/5.0 (iPhone)';
  const desktop = 'Mozilla/5.0 (Windows NT 10.0)';
  assert.equal(matchesDeviceRule(null, desktop), true);
  assert.equal(matchesDeviceRule('', desktop), true);
  assert.equal(matchesDeviceRule('all', desktop), true);
  assert.equal(matchesDeviceRule('mobile', mobile), true);
  assert.equal(matchesDeviceRule('mobile', desktop), false);
  assert.equal(matchesDeviceRule('desktop', desktop), true);
  assert.equal(matchesDeviceRule('desktop', mobile), false);
  assert.equal(matchesDeviceRule('mobile,desktop', desktop), true);
  assert.equal(matchesDeviceRule(' MOBILE ', mobile), true);
});

test('matchesPageRule: exact/wildcard/multi/empty', () => {
  assert.equal(matchesPageRule(null, '/x'), true);
  assert.equal(matchesPageRule('', '/x'), true);
  assert.equal(matchesPageRule('/download', '/download'), true);
  assert.equal(matchesPageRule('/download', '/download/foo'), false);
  assert.equal(matchesPageRule('/releases/*', '/releases/v1.0'), true);
  assert.equal(matchesPageRule('/releases/*', '/download'), false);
  assert.equal(matchesPageRule('/download,/releases/*', '/releases/v1.0'), true);
  assert.equal(matchesPageRule('*', '/anything/here'), true);
  // 有规则但无路径上下文 → 保守 false
  assert.equal(matchesPageRule('/download', undefined), false);
  assert.equal(matchesPageRule('/download', ''), false);
});

test('pickWeighted respects weight ratio', () => {
  const items = ['a', 'b'];
  const w = (s: string) => (s === 'b' ? 3 : 1);
  assert.equal(pickWeighted(items, w, () => 0), 'a');
  assert.equal(pickWeighted(items, w, () => 0.999), 'b');
  assert.equal(pickWeighted(items, w, () => 0.24), 'a'); // 0.24*4=0.96 < 1
  assert.equal(pickWeighted(items, w, () => 0.3), 'b'); // 0.3*4=1.2 >= 1
});

test('pickWeighted clamps non-positive weights to 1', () => {
  const items = ['a', 'b'];
  const w = (s: string) => (s === 'a' ? 0 : -5);
  assert.equal(pickWeighted(items, w, () => 0), 'a');
  assert.equal(pickWeighted(items, w, () => 0.99), 'b');
});
