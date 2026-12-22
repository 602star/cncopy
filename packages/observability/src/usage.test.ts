import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { instrumentDb } from './sqlite';
import { readServiceUsage, reportServiceUsage } from './usage';
import {
  latestProcessStats,
  sampleProcessStats,
  startProcessSampler,
  stopProcessSampler,
} from './process';

/** 与 packages/db/migrations/0015 保持一致的建表语句（测试内自建，不依赖迁移）。 */
const DDL = `
CREATE TABLE service_metrics (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  service text NOT NULL,
  pid integer,
  cpu_percent real,
  memory_bytes integer,
  heap_used_bytes integer,
  heap_total_bytes integer,
  eventloop_lag_ms real,
  uptime_seconds integer,
  reported_at integer NOT NULL
);
CREATE UNIQUE INDEX service_metrics_service_unique ON service_metrics (service);
`;

function stats(overrides: Partial<ReturnType<typeof sampleProcessStats>> = {}) {
  return {
    pid: 1234,
    cpuPercent: 12.5,
    cpuSingleCorePercent: 100,
    rssBytes: 64 * 1024 * 1024,
    heapUsedBytes: 8 * 1024 * 1024,
    heapTotalBytes: 16 * 1024 * 1024,
    externalBytes: 2 * 1024 * 1024,
    arrayBuffersBytes: 1024 * 1024,
    eventLoopLagMs: 1.25,
    eventLoopLagP95Ms: 3.1,
    eventLoopLagP99Ms: 4.5,
    eventLoopUtilization: 2.5,
    uptimeSeconds: 3600,
    nodeVersion: 'v26.0.0',
    cores: 8,
    ...overrides,
  };
}

test('服务占用上报后可原样读回', () => {
  const db = instrumentDb(new Database(':memory:'), 'usagetest');
  db.exec(DDL);

  const before = Date.now();
  reportServiceUsage(db, 'admin', stats());

  const rows = readServiceUsage(db);
  assert.equal(rows.length, 1);
  const r = rows[0]!;
  assert.equal(r.service, 'admin');
  assert.equal(r.pid, 1234);
  assert.equal(r.cpuPercent, 12.5);
  assert.equal(r.memoryBytes, 64 * 1024 * 1024);
  assert.equal(r.heapUsedBytes, 8 * 1024 * 1024);
  assert.equal(r.heapTotalBytes, 16 * 1024 * 1024);
  assert.equal(r.eventLoopLagMs, 1.25);
  assert.equal(r.uptimeSeconds, 3600);

  // reported_at 以 Unix 秒落库、读回为 Date：必须落在本次调用附近，
  // 这里同时锁住「秒 ↔ 毫秒」换算（算错会差 1000 倍，直接落到 1970 或未来）。
  const skewMs = Math.abs(r.reportedAt.getTime() - before);
  assert.ok(skewMs < 5_000, `reportedAt 偏差 ${skewMs}ms，疑似秒/毫秒换算错误`);

  db.close();
});

test('同一服务重复上报只保留最新一行', () => {
  const db = instrumentDb(new Database(':memory:'), 'usagetest');
  db.exec(DDL);

  reportServiceUsage(db, 'web', stats({ cpuPercent: 5, uptimeSeconds: 10 }));
  reportServiceUsage(db, 'web', stats({ cpuPercent: 42, uptimeSeconds: 20 }));

  const rows = readServiceUsage(db);
  assert.equal(rows.length, 1, '同服务应只有一行（ON CONFLICT 覆盖）');
  assert.equal(rows[0]!.cpuPercent, 42);
  assert.equal(rows[0]!.uptimeSeconds, 20);

  db.close();
});

test('多服务各自保留一行并按 service 排序', () => {
  const db = instrumentDb(new Database(':memory:'), 'usagetest');
  db.exec(DDL);

  reportServiceUsage(db, 'web', stats({ cpuPercent: 1 }));
  reportServiceUsage(db, 'admin', stats({ cpuPercent: 2 }));

  const rows = readServiceUsage(db);
  assert.deepEqual(
    rows.map((r) => r.service),
    ['admin', 'web'],
  );

  db.close();
});

test('表不存在时读写都不抛错（迁移未应用的降级路径）', () => {
  const db = instrumentDb(new Database(':memory:'), 'usagetest');

  // 不应抛出：观测失败不能影响业务主路径。
  reportServiceUsage(db, 'admin', stats());
  assert.deepEqual(readServiceUsage(db), []);

  db.close();
});

test('CPU 占用未知时写 NULL 而不是 0', () => {
  const db = instrumentDb(new Database(':memory:'), 'usagetest');
  db.exec(DDL);

  reportServiceUsage(db, 'admin', stats({ cpuPercent: null }));

  const rows = readServiceUsage(db);
  assert.equal(rows[0]!.cpuPercent, null, '未知必须保持 NULL，不能用 0 冒充');
  // 同一行的其它指标仍应正常写入。
  assert.equal(rows[0]!.memoryBytes, 64 * 1024 * 1024);

  db.close();
});

test('sampleProcessStats 产出合理值，首采 CPU 为 null', async () => {
  const first = sampleProcessStats('proctest');
  assert.equal(first.pid, process.pid);
  assert.ok(first.cores >= 1);
  assert.equal(first.cpuPercent, null, '首采只填充基准，CPU 应为 null');
  assert.ok(first.rssBytes !== null && first.rssBytes > 0, 'RSS 应可读');
  assert.ok(first.heapUsedBytes !== null && first.heapUsedBytes > 0, '堆用量应可读');
  assert.ok(first.uptimeSeconds >= 0);
  assert.equal(first.nodeVersion, process.version);

  // 直方图每 10ms 采样。高负载时，单个定时器可能与首次采样在同一轮触发。
  // 分三轮让出事件循环，确保在读取均值前已经跨过一个完整的采样间隔。
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  const second = sampleProcessStats('proctest');
  assert.ok(second.cpuPercent !== null, '第二次采样应给出 CPU 占用率');
  assert.ok(
    second.cpuPercent >= 0 && second.cpuPercent <= 100,
    `CPU 占用率应在 0-100，实际 ${second.cpuPercent}`,
  );
  // 事件循环延迟直方图需要先积累样本；若 monitorEventLoopDelay 未能启用，
  // 该字段会永远为 null（页面一直显示「—」），因此这里必须锁住它真的产出数值。
  assert.ok(second.eventLoopLagMs !== null, '第二次采样应给出事件循环延迟均值');
  assert.ok(second.eventLoopLagMs >= 0, `延迟应为非负数，实际 ${second.eventLoopLagMs}`);

  // latestProcessStats 应反映最近一次采样。
  assert.deepEqual(latestProcessStats('proctest'), second);
  assert.equal(latestProcessStats('never-sampled'), null);
});

// 采样循环的发布契约：首个样本只填基准（无窗口），不能对外发布；
// 否则页面会先看到一行 CPU 为「—」的数据。
test('startProcessSampler 首个样本不发布，建立窗口后才发布', async () => {
  const published: Array<number | null> = [];

  startProcessSampler(
    'publishtest',
    (stats) => {
      published.push(stats.cpuPercent);
    },
    25, // 测试注入短周期，避免拖慢 CI
  );

  await new Promise((r) => setTimeout(r, 180));
  stopProcessSampler();

  assert.ok(published.length > 0, '至少应产生一次发布');
  for (const cpu of published) {
    assert.ok(cpu !== null, `发布出去的 CPU 不应为 null，实际 ${cpu}`);
    assert.ok(cpu >= 0 && cpu <= 100, `CPU 应在 0-100，实际 ${cpu}`);
  }
});
