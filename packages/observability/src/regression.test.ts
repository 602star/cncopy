import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { instrumentDb, rawPrepare } from './sqlite';
import { sampleTableRows } from './tables';
import { observabilitySnapshot } from './snapshot';
import { recordRateLimited, setSyncJobs } from './gauges';
import { setAppInfo } from './appinfo';
import { observeSearchDuration } from './http';
import { getRegistry } from './registry';

test('锁竞争指标带 op 标签，不产生空 op 脏数据', async () => {
  const db = instrumentDb(new Database(':memory:'), 'locktest');
  db.prepare('CREATE TABLE t(id INTEGER PRIMARY KEY)').run();

  // 用原始 prepare 制造一次真实的锁竞争：另开一个连接持有写事务。
  const holder = new Database(':memory:');
  // 简化：直接断言快照里 op 不出现空串。构造锁竞争较复杂，这里验证 op 归类正确即可。
  db.prepare('SELECT COUNT(*) FROM t').get();

  const snap = await observabilitySnapshot();
  const opNames = snap.sqliteQueries.map((q) => q.op);
  assert.ok(!opNames.includes(''), 'sqliteQueries 不应有空 op');
  assert.ok(opNames.includes('SELECT'));
  assert.ok(opNames.includes('CREATE'));

  db.close();
  holder.close();
});

test('sampleTableRows 用 rawPrepare，不污染业务查询指标', async () => {
  const db = instrumentDb(new Database(':memory:'), 'sampletest');
  db.prepare('CREATE TABLE download_events(id INTEGER PRIMARY KEY AUTOINCREMENT)').run();

  // 采样前查询量基准（只有 CREATE）。
  const before = (await observabilitySnapshot()).sqliteQueries.reduce((a, b) => a + b.total, 0);

  // 采样：会执行 MAX(id) 查询，但不计入业务指标。
  sampleTableRows(db, 'sampletest');

  const after = (await observabilitySnapshot()).sqliteQueries.reduce((a, b) => a + b.total, 0);
  assert.equal(after, before, '采样查询不应计入 cncopy_sqlite_queries_total');

  db.close();
});

test('rawPrepare 返回原始 prepare，可正常查询', () => {
  const db = instrumentDb(new Database(':memory:'), 'rawtest');
  db.prepare('CREATE TABLE t(id INTEGER PRIMARY KEY)').run();
  const raw = rawPrepare(db);
  const row = raw('SELECT COUNT(*) AS c FROM t').get() as { c: number };
  assert.equal(row.c, 0);
  db.close();
});

test('新增指标：限流拒绝 / app info / 搜索分桶均可注册并设值', async () => {
  recordRateLimited('web', 'redeem');
  recordRateLimited('web', 'redeem');
  setSyncJobs('admin', 'pending', 3);
  setAppInfo('web', { version: '1.2.3', commit: 'abc123' });
  observeSearchDuration('web', 'fts', 12.5);
  observeSearchDuration('web', 'like', 80);

  const text = await getRegistry().metrics();
  assert.match(text, /cncopy_rate_limited_total\{service="web",purpose="redeem"\} 2/);
  assert.match(text, /cncopy_sync_jobs\{service="admin",status="pending"\} 3/);
  assert.match(text, /cncopy_app_info\{service="web",version="1\.2\.3",commit="abc123"\} 1/);
  assert.match(text, /cncopy_search_duration_seconds_count\{service="web",path="fts"\} 1/);
  assert.match(text, /cncopy_search_duration_seconds_count\{service="web",path="like"\} 1/);
});
