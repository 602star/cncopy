// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createConnection,
  createDb,
  migrationsFolder,
  projects,
  sites,
  releases,
  releaseAssets,
  adCampaigns, downloadFeedback,
} from '@cncopy/db';
import {
  listPublicAssetNames,
  listPublicReleases,
  listReleaseDownloads,
  getPublicReleaseByTag,
} from './releases';
import { attachDistributions, getPanDistributionsForProject } from './distributions';
import {
  eventBufferDepth,
  recordRedeemEvent,
  recordRedirectEvent,
  recordFreeDirectEvent,
} from './events';
import { recordAdEventBuffered, adEventBufferDepth } from './ad-events';

let pool: ReturnType<typeof createConnection>;
vi.mock('./db', () => ({ getPool: () => pool }));
vi.mock('./conversion-db', () => ({ getConversionDb: () => createDb(pool) }));

beforeEach(() => {
  pool = createConnection(':memory:');
  for (const file of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    pool.exec(readFileSync(path.join(migrationsFolder(), file), 'utf8'));
  }
  const db = createDb(pool);
  db.insert(projects)
    .values([1, 2].map((id) => ({ id, key: 'p' + id, name: 'P' + id })))
    .run();
  db.insert(sites).values({ id: 1, project_id: 1, domain: 'demo.test' }).run();
  db.insert(adCampaigns).values({ id: 1, name: 'sample', creative: {} }).run();
  db.insert(releases)
    .values([
      { id: 1, project_id: 1, tag: 'old' },
      { id: 2, project_id: 1, tag: 'stable', body: 'details' },
      { id: 3, project_id: 1, tag: 'hidden', draft: true },
      { id: 4, project_id: 2, tag: 'stable' },
    ])
    .run();
  db.insert(releaseAssets)
    .values(
      [1, 2, 3, 4].map((id) => ({
        id,
        release_id: id,
        project_id: id === 4 ? 2 : 1,
        name: 'file' + id,
        size: 64,
        browser_download_url: 'https://example.test/app',
      })),
    )
    .run();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  pool.close();
});

it('仅选中版本加载资产，首页和下载页不读取版本正文', async () => {
  const latest = await listPublicReleases(1, 'latest');
  expect(latest.map((r) => r.tag)).toEqual(['stable']);
  expect(latest[0]).not.toHaveProperty('body');
  expect((await listPublicReleases(1)).map((r) => r.tag)).toEqual(['stable', 'old']);
  expect((await listPublicReleases(1, 'changelog'))[0]?.body).toBe('details');
  expect((await listPublicAssetNames(1)).sort()).toEqual(['file1', 'file2']);
  expect(await listReleaseDownloads(1, 3)).toEqual([]);
  expect(await listReleaseDownloads(1, 4)).toEqual([]);
  const assets = await attachDistributions(await listReleaseDownloads(1, 2));
  expect(assets).toMatchObject([{ name: 'file2', distributions: [] }]);
  expect(assets[0]).not.toHaveProperty('browser_download_url');
  expect(await getPanDistributionsForProject(1)).toEqual([]);
  expect(await getPublicReleaseByTag(1, 'hidden')).toBeNull();
  expect((await getPublicReleaseByTag(1, 'stable'))?.assets[0]?.name).toBe('file2');
});

it('真实 SQLite 能接收两类各 5000 条突发事件，归因和时间保留在入队时刻', () => {
  vi.stubEnv('DATABASE_URL', 'file::memory:');
  vi.useFakeTimers();
  const timestamp = Date.parse('2026-12-12T15:59:59.900Z');
  vi.setSystemTime(timestamp);
  const request = new Request('https://demo.test', {
    headers: { referer: 'https://demo.test/guide?q=1' },
  });
  const input = { siteId: 1, assetId: 1, request };
  for (let i = 0; i < 5000; i++) {
    recordRedeemEvent({ ...input, outcome: 'success' });
    recordAdEventBuffered({
      siteId: 1,
      campaignId: 1,
      placementId: null,
      slotKey: 'demo',
      eventType: 'rendered',
    });
  }
  expect(eventBufferDepth()).toBe(5000);
  expect(adEventBufferDepth()).toBe(5000);
  vi.runAllTimers();
  recordRedirectEvent({ ...input, channel: 'github', ref: 'guide' });
  recordRedirectEvent({ ...input, channel: 'pan', provider: 'ali' });
  recordFreeDirectEvent({ ...input, outcome: 'success' });
  recordFreeDirectEvent({ ...input, outcome: 'fail', errorCode: 'limit' });
  recordRedeemEvent({ ...input, outcome: 'fail' });
  vi.runAllTimers();
  expect(eventBufferDepth() + adEventBufferDepth()).toBe(0);
  const rows = pool
    .prepare('SELECT channel, COUNT(*) AS n FROM download_events GROUP BY channel')
    .all() as { channel: string; n: number }[];
  expect(Object.fromEntries(rows.map((r) => [r.channel, r.n]))).toEqual({
    redeem_success: 5000,
    'redeem_fail:unknown': 1,
    free_direct: 1,
    'free_direct_fail:limit': 1,
    github: 1,
    'pan:ali': 1,
  });
  expect(pool.prepare('SELECT COUNT(*) AS n FROM ad_events').get()).toEqual({ n: 5000 });
  expect(pool.prepare("SELECT referrer FROM download_events WHERE channel='github'").get()).toEqual(
    { referrer: 'ref:guide' },
  );
  expect(
    pool.prepare("SELECT referrer,created_at FROM download_events WHERE channel='pan:ali'").get(),
  ).toEqual({
    referrer: 'https://demo.test/guide',
    created_at: Math.floor(timestamp / 1000),
  });
}, 30_000); // 1 万条 SQLite 写入在启用 V8 覆盖率时可能超过默认 5 秒。

vi.mock('./site-context', () => ({
  resolvePrimarySiteForRoute: async () => ({ id: 1, projectId: 1 }),
}));
vi.mock('@cncopy/config', () => ({
  loadPlatformEnv: () => ({ TICKET_SIGNING_SECRET: 'fixture-secret' }),
}));

it('状态接口只为同站同文件的失败或超时请求提供渠道，不写券、不返回外部地址', async () => {
  const { hashTicketToken } = await import('@cncopy/shared');
  const { POST } = await import('../app/api/download/status/route');
  const ticket = 'fixture-ticket-1234567890';
  const now = Math.floor(Date.now() / 1000);
  pool
    .prepare(
      'INSERT INTO download_tickets(id,token_hash,site_id,asset_id,created_at,expires_at,max_requests) VALUES(1,?,1,2,?,?,12)',
    )
    .run(hashTicketToken('fixture-secret', ticket), now, now + 600);
  pool.exec(`INSERT INTO asset_distributions(project_id,type,provider,url,status,pan_health,created_at,updated_at) VALUES
    (1,'PAN','QUARK','https://pan.quark.cn/s/ok','READY','healthy',1,1),
    (1,'PAN','OTHER','https://example.test','READY','dead',1,1),
    (2,'PAN','BAIDU','https://pan.baidu.com/s/other','READY','healthy',1,1)`);
  const status = (asset_id = 2) =>
    POST(
      new Request('https://demo.test/api/download/status', {
        method: 'POST',
        body: JSON.stringify({ ticket, asset_id }),
      }),
    );
  expect((await status(1)).status).toBe(404);
  expect((await (await status()).json()).alternatives).toEqual([]);
  pool
    .prepare(
      "INSERT INTO download_attempts(id,ticket_id,state,is_range,bytes_sent,outcome,started_at,updated_at) VALUES('test',1,'failed',0,0,'UPSTREAM_ERROR',?,?)",
    )
    .run(now, now);
  const result = await (await status()).json();
  expect(result.state).toBe('failed');
  expect(result.alternatives.map((r: { channel: string }) => r.channel)).toEqual(['github', 'pan']);
  expect(JSON.stringify(result)).not.toContain('https://');
  pool.prepare("UPDATE download_attempts SET state='transferring',updated_at=?").run(now - 60);
  expect(await (await status()).json()).toMatchObject({
    state: 'unknown',
    remaining_requests: 12,
    alternatives: result.alternatives,
  });
  pool.exec(`UPDATE download_tickets SET max_requests=0,consumed_at=unixepoch();
    INSERT INTO download_request_charges(request_hash,ticket_id,expires_at,pending) VALUES ('last',1,unixepoch()+45,2)`);
  expect(await (await status()).json()).toMatchObject({
    valid: true,
    reason: null,
    state: 'settling',
    pending_requests: 1,
    remaining_requests: 0,
    alternatives: [],
  });
  pool.exec('UPDATE download_attempts SET updated_at=unixepoch()');
  expect(await (await status()).json()).toMatchObject({ valid: true, state: 'transferring' });
  pool.exec('UPDATE download_request_charges SET pending=0');
  expect(await (await status()).json()).toMatchObject({ valid: false, reason: 'TICKET_EXHAUSTED' });
  pool.exec(
    "UPDATE download_tickets SET max_requests=1,consumed_at=NULL; UPDATE download_attempts SET state='failed',refunded=1",
  );
  expect(await (await status()).json()).toMatchObject({
    valid: true,
    state: 'failed',
    refunded: true,
    remaining_requests: 1,
  });
  pool.exec('UPDATE releases SET draft=1');
  expect((await status()).status).toBe(410);
});

it('反馈拒绝跨项目文件和隐藏版本，重复反馈合并并重新打开，超限返回 429', async () => {
  const { POST } = await import('../app/api/download-feedback/route');
  const report = (asset: number, tag = 'stable') => POST(new Request('https://demo.test/api/download-feedback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ asset, tag, reason: '安装包损坏' }),
  }));
  expect((await report(4)).status).toBe(404);
  expect((await report(3, 'hidden')).status).toBe(404);
  expect((await report(2)).status).toBe(204);
  const db = createDb(pool);
  db.update(downloadFeedback).set({ resolved_at: new Date() }).run();
  expect((await report(2)).status).toBe(204);
  expect(db.select().from(downloadFeedback).all()).toMatchObject([{ reports: 2, site_id: 1, resolved_at: null }]);
  expect((await report(2)).status).toBe(204);
  expect((await report(2)).status).toBe(429);
});

it('签名发卡接口拒绝无效签名，重复请求只分配一次，响应禁止缓存', async () => {
  const { createHmac } = await import('node:crypto');
  const { createRedeemBatch } = await import('@cncopy/services');
  const { POST } = await import('../app/api/cards/issue/route');
  const secret = 'd'.repeat(64);
  const signing = 's'.repeat(64);
  vi.stubEnv('CARD_DERIVATION_SECRET', secret);
  vi.stubEnv('CARD_SIGNING_SECRET', signing);
  vi.stubEnv('REDEEM_CODE_PEPPER', 'fixture-pepper');
  const { batchId } = createRedeemBatch({
    db: createDb(pool), siteId: 1, name: 'test', quantity: 1, maxUses: 1, validFrom: null, expiresAt: null,
    scopeType: 'site', scopeId: null, salesChannel: null, note: null, createdBy: null,
    cardSecret: secret, codePepper: 'fixture-pepper',
  });
  const key = createHmac('sha256', signing).update('issue-v1:1:' + batchId).digest('hex');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ batch_id: batchId, order_id: 'demo:1' });
  const sig = createHmac('sha256', key).update([timestamp, 'demo:1', body].join('\n')).digest('hex');
  const send = (signature: string, raw = body) => POST(new Request('https://demo.test/api/cards/issue', {
    method: 'POST', body: raw, headers: {
      'Content-Type': 'application/json', 'Idempotency-Key': 'demo:1', 'X-Signature': signature, 'X-Timestamp': timestamp,
    },
  }));
  expect((await send(sig, ' '.repeat(4100))).status).toBe(413);
  expect((await send('bad')).status).toBe(401);
  const issued = await send(sig);
  expect(issued.status).toBe(200);
  expect(issued.headers.get('Cache-Control')).toBe('no-store');
  const result = await issued.json();
  expect(result.code).toMatch(/^[A-F0-9-]+$/);
  expect(await (await send(sig)).json()).toEqual(result);
});
