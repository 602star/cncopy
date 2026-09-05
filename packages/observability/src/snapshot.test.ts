import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { instrumentDb } from './sqlite';
import { observabilitySnapshot } from './snapshot';
import { setSlowQueryThresholdForTest } from './threshold';

test('observabilitySnapshot 生成结构化指标', async () => {
  setSlowQueryThresholdForTest(50);
  const db = instrumentDb(new Database(':memory:'), 'snap');
  db.prepare('CREATE TABLE t(id INTEGER PRIMARY KEY)').run();
  db.prepare('SELECT COUNT(*) FROM t').get();

  const snap = await observabilitySnapshot();

  assert.equal(snap.slowQueryThresholdMs, 50);
  // 有 CREATE 和 SELECT 两次查询。
  const totalQueries = snap.sqliteQueries.reduce((a, b) => a + b.total, 0);
  assert.equal(totalQueries, 2);
  // 查询总量应按 op 正确归类。
  const opSet = new Set(snap.sqliteQueries.map((q) => q.op));
  assert.ok(opSet.has('CREATE'));
  assert.ok(opSet.has('SELECT'));
  // 快照各字段存在且为合理类型。
  assert.ok(Array.isArray(snap.tableRows));
  assert.ok(Array.isArray(snap.dbSizeBytes));
  assert.ok(Array.isArray(snap.httpRequests));
  assert.ok(Array.isArray(snap.gauges));
  assert.equal(typeof snap.sqliteAvgQueryMs, 'number');
  assert.equal(typeof snap.httpAvgMs, 'number');

  // tableRows 的 table 名不应带 `table=` 前缀（需 stripPrefix 处理）。
  for (const t of snap.tableRows) {
    assert.ok(!t.table.startsWith('table='), `unexpected table label: ${t.table}`);
  }

  db.close();
  setSlowQueryThresholdForTest(100);
});
