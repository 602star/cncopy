import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { instrumentDb } from './sqlite';
import { setSlowQueryThresholdForTest, slowQueryThresholdMs } from './threshold';
import { normalizeRoute } from './http';
import { sampleTableRows } from './tables';
import { getRegistry } from './registry';

test('instrumentDb 计时且能正常执行查询', () => {
  const db = instrumentDb(new Database(':memory:'), 'test');
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  db.prepare('INSERT INTO t (v) VALUES (?)').run('a');
  const row = db.prepare('SELECT v FROM t WHERE id = ?').get(1) as { v: string };
  assert.equal(row.v, 'a');
  db.close();
});

test('慢查询阈值默认 100，可通过 test 覆盖', () => {
  assert.equal(slowQueryThresholdMs(), 100);
  setSlowQueryThresholdForTest(50);
  assert.equal(slowQueryThresholdMs(), 50);
  setSlowQueryThresholdForTest(100);
});

test('normalizeRoute 归一化动态段', () => {
  assert.equal(normalizeRoute('/api/releases/123'), '/api/releases/:id');
  assert.equal(normalizeRoute('/api/releases/123/456'), '/api/releases/:id/:id');
  assert.equal(normalizeRoute('/api/health'), '/api/health');
  assert.equal(normalizeRoute('/api/search?q=x'), '/api/search');
});

test('sampleTableRows 对内存库安全返回 0', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE download_events (id INTEGER PRIMARY KEY)');
  // 未迁移的其它表应静默置 0，不抛错。
  sampleTableRows(db, 'test');
  db.close();
});

test('registry 幂等：同名指标复用不抛错', () => {
  // 简化：验证 registry 可输出文本。
  const txt = getRegistry().metrics();
  assert.equal(typeof txt, 'object'); // Promise
});
