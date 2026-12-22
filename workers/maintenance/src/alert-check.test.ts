import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { runBackupCycle, backupHealth, startBackupScheduler } from './backup-scheduler';
import { verifiedBackups } from './full-backup';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createDb,
  createConnection,
  migrationsFolder,
  projects,
  sites,
  releases,
  releaseAssets,
  assetDistributions, downloadFeedback,
  settings,
  SETTINGS_KEYS,
  gatewayNodes,
  gatewayMetrics,
} from '@cncopy/db';
import {
  downloadHealth,probeReleaseLinks,gatewaySnapshot, createRedeemBatch, issueCard,
  routeGateways,
  readAlertCenter,
  updateAlerts,
  type AlertEvent,
  type AlertPayload,
  type NotifyConfig,
} from '@cncopy/services';
import { collectAlerts, checkAlerts } from './alert-check';

const now = new Date('2026-12-14T10:00:00Z');
const after = (sec: number) => new Date(now.getTime() + sec * 1000);
function fixture(t: TestContext, file = ':memory:') {
  const pool = createConnection(file);
  t.after(() => pool.close());
  for (const f of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    pool.exec(readFileSync(path.join(migrationsFolder(), f), 'utf8'));
  }
  return { db: createDb(pool), pool };
}

test('最新健康指标覆盖同秒旧记录，禁用、占位地址及过期节点不调度，恢复后重新加入', (t) => {
  const { db, pool } = fixture(t);
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    db.insert(gatewayNodes)
      .values({
        node_id: id,
        name: id,
        weight: id === 'a' ? 10 : 3,
        endpoint: id === 'e' ? 'auto-registered' : id + ':3458',
        last_heartbeat_at: now,
        created_at: after(-100),
        enabled: id !== 'c',
      })
      .run();
    db.insert(gatewayMetrics)
      .values({ node_id: id, reported_at: id === 'd' ? after(-61) : now, healthy: true })
      .run();
  }
  const ids = () => routeGateways(db, now).map((n) => n.node_id);
  assert.deepEqual(ids(), ['a', 'b']);
  db.insert(gatewayMetrics)
    .values({ node_id: 'a', reported_at: now, healthy: false, disk_usage: 0.96 })
    .run();
  assert.deepEqual(ids(), ['b']);
  assert.deepEqual(
    gatewaySnapshot(db, now).map((n) => n.health),
    ['unhealthy', 'ready', 'disabled', 'stale', 'ready'],
  );
  assert.ok(collectAlerts(db, now).some((a) => a.key === 'disk:a' && a.severity === 'critical'));
  db.insert(gatewayMetrics)
    .values({ node_id: 'a', reported_at: now, healthy: true, disk_usage: 0.2 })
    .run();
  assert.deepEqual(ids(), ['a', 'b']);
  assert.ok(!collectAlerts(db, now).some((a) => a.key === 'disk:a' || a.key === 'node:a'));
  pool.exec("UPDATE gateway_nodes SET enabled=0 WHERE node_id='a'");
  assert.deepEqual(ids(), ['b']);
  assert.equal(routeGateways(db, after(61)).length, 0);
});

test('无通知配置也记录网盘和站点失败率，排除用户中断、过期样本及低流量，并单独恢复', async (t) => {
  const { db, pool } = fixture(t);
  db.insert(projects).values({ id: 1, key: 'test', name: 'Test' }).run();
  db.insert(sites)
    .values([
      { id: 1, project_id: 1, domain: 'one.test' },
      { id: 2, project_id: 1, domain: 'two.test' },
    ])
    .run();
  db.insert(releases).values({ id: 1, tag: 'v1', project_id: 1 }).run();
  db.insert(releaseAssets)
    .values({
      id: 1,
      release_id: 1,
      project_id: 1,
      name: 'app',
      size: 1,
      browser_download_url: 'https://example.test',
    })
    .run();
  db.insert(assetDistributions)
    .values({
      id: 1,
      type: 'PAN',
      status: 'READY',
      pan_health: 'dead',
      project_id: 1,
      provider: 'QUARK',
    })
    .run();
  const insert = pool.prepare(
    'INSERT INTO download_sessions(site_id,asset_id,outcome,created_at,started_at) VALUES(?,1,?,?,1)',
  );
  for (let i = 0; i < 20; i++) {
    insert.run(1, i < 2 ? 'UPSTREAM_ERROR' : 'success', after(-15).getTime() / 1000);
    insert.run(1, 'CLIENT_ABORT', after(-15).getTime() / 1000);
    insert.run(2, 'UPSTREAM_ERROR', after(-901).getTime() / 1000);
  }
  insert.run(2, 'UPSTREAM_ERROR', after(-1).getTime() / 1000);
  const events = collectAlerts(db, now);
  assert.deepEqual(
    events.map((e) => e.key),
    ['download:1', 'pan:1'],
  );
  await updateAlerts(db, 'platform', events, now);
  assert.equal(readAlertCenter(db).alerts.length, 2);
  await updateAlerts(db, 'platform', collectAlerts(db, after(901)), after(901));
  const center = readAlertCenter(db);
  assert.equal(center.enabled, false);
  assert.equal(center.alerts[0]?.fingerprint, 'platform:pan:1');
  assert.equal(center.alerts[1]?.status, 'resolved');
  assert.equal(center.alerts[1]?.last_notified_at, null);
  assert.equal((await checkAlerts(db)).status, 'ok');
});

test('告警按来源隔离，数值变化不刷屏，升级和恢复立即通知，发送失败下次重试', async (t) => {
  const { db } = fixture(t);
  db.insert(settings)
    .values([
      { key: SETTINGS_KEYS.ALERT_ENABLED, value: 'true' },
      { key: SETTINGS_KEYS.ALERT_WEBHOOK_URL, value: 'https://example.invalid' },
    ])
    .run();
  const calls: AlertPayload[] = [];
  const send = async (_: NotifyConfig, payload: AlertPayload) => {
    calls.push(payload);
    return calls.length === 1
      ? { delivered: [], skipped: [], failed: ['test'] }
      : { delivered: ['test'], skipped: [], failed: [] };
  };
  const event: AlertEvent = { key: 'disk:1', summary: '磁盘', message: '91%', severity: 'warning' };
  await updateAlerts(db, 'platform', [event], now, send);
  assert.equal(readAlertCenter(db).alerts[0]?.last_notified_at, null);
  await updateAlerts(db, 'platform', [event], after(10), send);
  await updateAlerts(db, 'platform', [{ ...event, message: '92%' }], after(20), send);
  assert.equal(calls.length, 2);
  await updateAlerts(db, 'platform', [{ ...event, severity: 'critical' }], after(30), send);
  assert.equal(calls[2]?.severity, 'critical');
  await updateAlerts(db, 'monitor', [event], after(40), send);
  await updateAlerts(db, 'platform', [], after(50), send);
  assert.match(calls[4]!.messages[0]!, /已恢复/);
  assert.equal(calls[4]?.severity, 'critical');
  assert.equal(readAlertCenter(db).alerts[0]?.fingerprint, 'monitor:disk:1');
  await updateAlerts(db, 'monitor', [{ ...event, resolved: true }], after(60), send);
  await updateAlerts(db, 'monitor', [{ ...event, resolved: true }], after(61), send);
  assert.equal(calls.length, 6);
  assert.ok(readAlertCenter(db).alerts.every((a) => a.status === 'resolved'));
});

test('带宽按累计字节差和 Mbps 计算，同秒去重，负载降权，重启和断报不误判为空闲', (t) => {
  const { db } = fixture(t);
  db.insert(gatewayNodes)
    .values({
      node_id: 'a',
      name: 'a',
      endpoint: 'a:3458',
      weight: 10,
      max_bandwidth_mbps: 100,
      last_heartbeat_at: now,
    })
    .run();
  const write = (sec: number, bytes: number, usage: number | null = null) =>
    db
      .insert(gatewayMetrics)
      .values({ node_id: 'a', reported_at: after(sec), bytes_sent: bytes, bandwidth_usage: usage })
      .run();
  const current = () => routeGateways(db, now)[0]!;
  write(-121, 0);
  write(-30, 100);
  assert.equal(current().bandwidth_usage, null);
  write(0, 101);
  write(0, 300000100);
  assert.equal(current().bandwidth_usage, 0.8);
  assert.equal(current().weight, 10);
  assert.equal(current().effective_weight, 5);
  write(1, 10);
  assert.equal(current().bandwidth_usage, null);
  write(2, 20000000);
  assert.equal(current().bandwidth_usage, 1);
  assert.equal(current().effective_weight, 1);
  write(3, 20000000, 0.2);
  assert.equal(current().bandwidth_usage, 0.2);
  assert.equal(current().effective_weight, 10);
});

test('完整备份独立开关，失败告警，恢复演练成功后解除告警并避免同周期重复运行', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cncopy-full-'));
  const env = {
    DATABASE_URL: 'file:' + path.join(root, 'db.sqlite'),
    FULL_BACKUP_DIR: path.join(root, 'snapshots'),
    UPLOAD_ROOT: path.join(root, 'uploads'),
    CONTENT_SITES_DIR: path.join(root, 'sites'),
  };
  const original = { ...process.env };
  Object.assign(process.env, env);
  const { db, pool } = fixture(t, env.DATABASE_URL);
  t.after(() => {
    for (const key of Object.keys(env)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
    rmSync(root, { recursive: true, force: true });
  });
  assert.equal((await runBackupCycle(db)).message, 'disabled');
  db.insert(settings).values({ key: SETTINGS_KEYS.FULL_BACKUP_ENABLED, value: 'true' }).run();
  const failure = await runBackupCycle(db);
  assert.equal(failure.status, 'error');
  await checkAlerts(db);
  const alert = () =>
    readAlertCenter(db).alerts.find((a) => a.fingerprint === 'platform:backup:full-backup');
  assert.equal(alert()?.status, 'firing');
  mkdirSync(env.CONTENT_SITES_DIR);
  writeFileSync(path.join(env.CONTENT_SITES_DIR, '首页.md'), 'test');
  const success = await runBackupCycle(db);
  assert.equal(success.status, 'ok', success.message);
  await checkAlerts(db);
  assert.equal(alert()?.status, 'resolved');
  assert.equal(verifiedBackups().length, 1);
  assert.equal((await runBackupCycle(db)).count, 0);
  assert.equal(backupHealth(db).overdue, false);
  assert.equal(backupHealth(db, new Date(Date.now() + 16 * 60_000)).overdue, true);
  pool.exec(
    "UPDATE obs_job_heartbeats SET last_status='running',last_started_at=unixepoch()-3700 WHERE job_key='full-backup'",
  );
  assert.equal(backupHealth(db).timeout, true);
  assert.equal(pool.open, true);
});

test('完整备份运行中可执行巡检，定时器不重入，停止时等待当前任务完成', async (t) => {
  const { db } = fixture(t);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const stop = startBackupScheduler(
    () => db,
    0,
    5,
    async () => {
      calls++;
      await gate;
      return { task: 'full-backup', status: 'ok', message: 'done' };
    },
  );
  try {
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(calls, 1);
    await checkAlerts(db);
    let stopped = false;
    const closing = stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(stopped, false);
    release();
    await closing;
    assert.equal(stopped, true);
  } finally {
    release();
    await stop();
  }
});

test('已发未兑换也扣减 API 库存，反馈处理后不再告警', t => {
  const { db } = fixture(t);
  db.insert(projects).values({ key: 'p', name: 'p' }).run();
  db.insert(sites).values({ project_id: 1, domain: 'test.example' }).run();
  db.insert(downloadFeedback).values({ site_id: 1, target: '下载页', reason: '下载异常', updated_at: now }).run();
  const { batchId } = createRedeemBatch({
    db, siteId: 1, name: 'cards', quantity: 1, maxUses: 2, validFrom: after(-60), expiresAt: null,
    scopeType: 'site', scopeId: null, salesChannel: null, note: null, createdBy: null,
    codePepper: 'test', cardSecret: 'test-key',
  });
  const active = (key: string) => collectAlerts(db, now).some(a => a.key === key);
  assert.ok(active('feedback:1'));
  assert.ok(!active('stock:1'));
  db.update(downloadFeedback).set({ resolved_at: now }).run();
  issueCard(db, { siteId: 1, batchId, orderId: 'order', key: 'key', secret: 'test-key', pepper: 'test' }, now);
  assert.ok(!active('feedback:1'));
  assert.ok(active('stock:1'));
});

test('旧版渠道不掩盖稳定版缺包，忽略预发布，补包恢复，授权分阶段提醒', async (t) => {
  const { db } = fixture(t);
  db.insert(projects)
    .values({ name: 'demo', key: 'demo', authorization_expires_at: after(30 * 86400) })
    .run();
  db.insert(sites).values({ domain: 'demo.test', project_id: 1, status: 'ACTIVE' }).run();
  db.insert(releases)
    .values(
      ['v1', 'v2', 'v3'].map((tag, i) => ({
        project_id: 1,
        tag,
        published_at: after(i - 3),
        prerelease: i === 2,
      })),
    )
    .run();
  function add(release_id: number) {
    const asset = db
      .insert(releaseAssets)
      .values({
        project_id: 1,
        release_id,
        name: 'a.zip',
        size: 100,
        browser_download_url: 'https://example.test/a.zip',
      })
      .returning()
      .get();
    db.insert(assetDistributions)
      .values({ asset_id: asset.id, type: 'GITHUB', status: 'READY' })
      .run();
  }
  add(1);
  assert.match(
    collectAlerts(db, now).find((e) => e.key === 'release:1')!.message,
    /v2.*缺少安装包/,
  );
  add(2);
  assert.ok(!collectAlerts(db, now).find((e) => e.key === 'release:1'));
  for (const days of [30, 7, 1, 0]) {
    const a = collectAlerts(db, after((30 - days) * 86400)).find(
      (e) => e.key === 'authorization:1',
    )!;
    assert.ok(a.summary.includes(days ? days + ' 天' : '已过期'));
  }
  db.update(projects)
    .set({ authorization_expires_at: after(100 * 86400) })
    .run();
  assert.ok(!collectAlerts(db, now).some((e) => e.key === 'authorization:1'));
});

test('下载巡检只用 HEAD 访问公开 GitHub Release，失效源站不能借用网关健康状态通过', async (t) => {
  const { db } = fixture(t);
  db.insert(projects).values({ name: 'test', key: 'app' }).run();
  db.insert(releases).values({ project_id: 1, tag: 'v1' }).run();
  const url = 'https://github.com/example/app/releases/download/v1/app.zip';
  db.insert(releaseAssets)
    .values({ project_id: 1, release_id: 1, name: 'app.zip', size: 123, browser_download_url: url })
    .run();
  db.insert(assetDistributions).values({ asset_id: 1, type: 'GITHUB', status: 'READY' }).run();
  const urls = new Set<string>();
  downloadHealth(db, 1, 'AUTH_REQUIRED', true, urls);
  assert.equal(urls.size, 0);
  downloadHealth(db, 1, 'PUBLIC', true, urls);
  assert.ok(urls.has(url));
  urls.add('https://example.test/unknown');
  const hits: string[] = [];
  await probeReleaseLinks(db,urls, async (input, options) => {
    hits.push(String(input) + ' ' + options?.method + ' ' + options?.redirect);
    return new Response(null, { status: 404 });
  });
  assert.deepEqual(hits, [url + ' HEAD manual']);
  assert.equal(downloadHealth(db, 1, 'PUBLIC', true).ok, false);
});

test('同阶段授权通知不重复，下一阶段失败后重试，续期自动恢复', async (t) => {
  const { db } = fixture(t);
  db.insert(settings)
    .values([
      { key: SETTINGS_KEYS.ALERT_ENABLED, value: 'true' },
      { key: SETTINGS_KEYS.ALERT_WEBHOOK_URL, value: 'https://example.invalid' },
    ])
    .run();
  let calls = 0;
  const send = async () =>
    ++calls === 2
      ? { delivered: [], skipped: [], failed: ['test'] }
      : { delivered: ['test'], skipped: [], failed: [] };
  const tick = (day: number, stage: number) =>
    updateAlerts(
      db,
      'platform',
      stage
        ? [{ key: 'authorization:1', summary: stage + ' 天', message: '授权', severity: 'warning' }]
        : [],
      after(day * 86400),
      send,
    );
  await tick(1, 30);
  await tick(2, 30);
  assert.equal(calls, 1);
  await tick(24, 7);
  await tick(25, 7);
  await tick(26, 7);
  assert.equal(calls, 3);
  await tick(27, 0);
  assert.equal(calls, 4);
  assert.equal(readAlertCenter(db).alerts[0]?.status, 'resolved');
});

test('2000 条链接在 50 轮内覆盖，切换连接后不重复，已失效状态可恢复',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'link-rotation-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const file=path.join(dir,'test.db')
 const {db}=fixture(t,file)
 const other=createConnection(file)
 t.after(()=>other.close())
 const db2=createDb(other)
 const urls=new Set(Array.from({length:2000},(_,i)=>'https://github.com/demo/app/releases/download/v1/'+i+'.zip'))
 const checked=new Set<string>()
 const request:typeof fetch=async input=>{
   const url=String(input)
   checked.add(url)
   return new Response(null,{status:url.endsWith('/0.zip')?404:200})
 }
 for(let i=0;i<50;i++) assert.equal(await probeReleaseLinks(i%2?db:db2,urls,request),40)
 assert.equal(checked.size,2000)
 assert.equal(await probeReleaseLinks(db,urls,request),0)
 other.exec("UPDATE release_checks SET next_at=0 WHERE status='dead'")
 assert.equal(await probeReleaseLinks(db,urls,async()=>new Response(null,{status:200})),1)
 assert.deepEqual(other.prepare("select count(*) n from release_checks where status='ok' and last_ok is not null").get(),{n:2000})
})
