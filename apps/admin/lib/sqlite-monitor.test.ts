import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createConnection } from '@cncopy/db';
import { sampleSqlite, SqliteHistory } from './sqlite-monitor';

test('按 WAL 提交计数，隔离写锁超时和队列读取，不修改数据', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'monitor test #'));
  const file = path.join(root, 'cncopy.db');
  const db = createConnection(file);
  const q = createConnection(file + '.web-ad.db');
  t.after(() => {
    db.close();
    q.close();
    rmSync(root, { recursive: true, force: true });
  });
  db.exec('CREATE TABLE t(n);');
  q.exec(
    'CREATE TABLE pending(queued_at); INSERT INTO pending VALUES (15); CREATE TABLE stats(id,n); INSERT INTO stats VALUES(1,1); CREATE TABLE dead(reason);',
  );
  symlinkSync(file, file + '.web-download.db');
  writeFileSync(
    file + '.web-metrics.json',
    '{"at":1,"queries":3,"slow":2,"locks":1,"threshold":100,"ignored":"secret"}',
  );
  const before = await sampleSqlite(file);
  assert.ok(before.counter);
  assert.equal(before.lock?.busy, false);
  assert.deepEqual(before.queues, [{ name: 'web-ad.db', pending: 1, firstAt: 15, isolated: 0 }]);
  assert.deepEqual(before.web, { at: 1, queries: 3, slow: 2, locks: 1, threshold: 100 });
  db.exec('BEGIN; INSERT INTO t VALUES (1); INSERT INTO t VALUES (2); COMMIT; BEGIN IMMEDIATE;');
  const during = await sampleSqlite(file);
  assert.equal(during.counter?.changes, before.counter.changes + 1);
  assert.deepEqual(during.lock, { busy: true, ms: null });
  db.exec('ROLLBACK');
  const after = await sampleSqlite(file);
  assert.deepEqual(after.counter, during.counter);
  assert.equal(after.lock?.busy, false);
  assert.equal(db.prepare('SELECT COUNT(*) FROM t').pluck().get(), 2);
});

test('滚动窗口过滤缺失样本、重建、计数回绕、长间隔与过期读数', () => {
  const h = new SqliteHistory();
  const add = (at: number, changes: number, id = 'a', ms: number | null = 1) =>
    h.add({
      at,
      size: at,
      counter: { id, changes },
      lock: { busy: ms === null, ms },
      queues: [],
      web: null,
    });
  assert.equal(h.snapshot(), null);
  add(1000, 100);
  assert.equal(h.snapshot(1000)?.current, null);
  add(6000, 110, 'a', 12);
  add(11000, 115, 'a', null);
  add(16000, 125, 'b');
  add(21000, 1, 'b');
  add(41000, 400, 'b');
  const r = h.snapshot(41000);
  assert.equal(r?.current, null);
  assert.equal(r?.average, 1.5);
  assert.equal(r?.p99, 12);
  assert.equal(r?.busy, 1);
  assert.equal(r?.growth, 40000);
  assert.equal(h.snapshot(58000), null);
  for (let i = 1; i <= 200; i++) add(41000 + i * 5000, 400 + i, 'b');
  assert.equal(h.snapshot(1041000)?.trend.length, 181);
  assert.equal(h.snapshot(1041000)?.p99, 1);
  assert.equal(h.snapshot(1041000)?.busy, 0);
});
