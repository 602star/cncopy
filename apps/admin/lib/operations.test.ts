import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  adCampaigns,
  adEvents,
  auditLogs,
  createDb,
  downloadAttempts,
  downloadFeedback,
  downloadTickets,
  migrationsFolder,
  projects,
  releaseAssets,
  releases,
  sites,
} from '@cncopy/db';
import { createRedeemBatch } from '@cncopy/services';
import { siteUpdateSchema, adCampaignUpdateSchema } from './validation';
import { getPool } from './db';
import { issueSession, SESSION_COOKIE } from './auth';
import { POST as lookup } from '../app/api/redeem-codes/lookup/route';
import { PATCH as change } from '../app/api/redeem-codes/[id]/route';
import { PATCH as resolve } from '../app/api/download-feedback/[id]/route';
import { GET as performance } from '../app/api/ad-performance/route';
import { getDashboardOverview } from './dashboard';

process.env.DATABASE_URL = 'file::memory:';
process.env.SESSION_SECRET = 'test-session-secret';
process.env.REDEEM_CODE_PEPPER = 'test-pepper';
let cookie: string;
before(async () => {
  const pool = getPool();
  assert.ok(pool.memory);
  for (const file of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    pool.exec(readFileSync(path.join(migrationsFolder(), file), 'utf8'));
  }
  const db = createDb(pool);
  db.insert(projects).values({ name: 'Demo', key: 'demo' }).run();
  db.insert(sites).values({ project_id: 1, domain: 'demo.test' }).run();
  cookie = SESSION_COOKIE + '=' + (await issueSession()).token;
});

function request(body?: unknown, method = 'POST') {
  return new Request('https://admin.test/api/test', {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
const ctx = { params: Promise.resolve({ id: '1' }) };

test('后台单码反查鉴权、摘要脱敏、下载记录、补次延期及禁用', async () => {
  const db = createDb(getPool());
  const created = createRedeemBatch({
    db,
    siteId: 1,
    name: 'sales',
    quantity: 1,
    maxUses: 2,
    validFrom: null,
    expiresAt: new Date(Date.now() - 1000),
    scopeType: 'site',
    scopeId: null,
    salesChannel: null,
    note: null,
    createdBy: null,
    codePepper: 'test-pepper',
  });
  const code = created.codes[0]!;
  db.insert(releases).values({ project_id: 1, tag: 'stable' }).run();
  db.insert(releaseAssets)
    .values({
      project_id: 1,
      release_id: 1,
      name: 'f',
      size: 1,
      browser_download_url: 'https://demo.test/f',
    })
    .run();
  db.insert(downloadTickets)
    .values({ code_id: 1, site_id: 1, asset_id: 1, token_hash: 'hidden', expires_at: new Date() })
    .run();
  db.insert(downloadAttempts)
    .values({
      id: 'x',
      ticket_id: 1,
      state: 'failed',
      started_at: new Date(),
      updated_at: new Date(),
    })
    .run();
  assert.equal(
    (await lookup(new Request('https://admin.test/api/test', { method: 'POST' }))).status,
    401,
  );
  const res = await lookup(request({ code: code.toLowerCase().replaceAll('-', ' ') }));
  assert.equal(res.status, 200);
  const detail = await res.json();
  assert.equal(detail.attempts[0].state, 'failed');
  assert.equal(detail.tickets[0].id, 1);
  assert.doesNotMatch(JSON.stringify(detail), /code_hash|token_hash|hidden/);
  assert.equal((await change(request({ add_uses: -1 }, 'PATCH'), ctx)).status, 400);
  for (const patch of [{ add_uses: 3 }, { extend_days: 7 }, { enabled: false }]) {
    assert.equal((await change(request(patch, 'PATCH'), ctx)).status, 200);
  }
  const updated = await (await lookup(request({ code }))).json();
  assert.equal(updated.enabled, false);
  assert.equal(updated.max_uses, 5);
  assert.ok(Date.parse(updated.expires_at) > Date.now() + 6 * 86400000);
  const logs = db.select().from(auditLogs).all();
  assert.equal(logs.length, 5);
  assert.ok(!JSON.stringify(logs).includes(code));
});

test('Dashboard 反馈处理校验版本，防止覆盖刚收到的反馈', async () => {
  const db = createDb(getPool());
  db.insert(downloadFeedback)
    .values({
      site_id: 1,
      target: '下载页',
      reason: '下载异常',
      reports: 2,
      updated_at: new Date(),
    })
    .run();
  assert.equal((await getDashboardOverview(db)).todos.feedback.length, 1);
  assert.equal((await resolve(request({ reports: 1 }, 'PATCH'), ctx)).status, 409);
  assert.equal((await resolve(request({ reports: 2 }, 'PATCH'), ctx)).status, 200);
  assert.equal((await getDashboardOverview(db)).todos.feedback.length, 0);
});

test('广告对比按站点与广告位分组，排除 30 天前的事件并且提醒到期', async () => {
  const db = createDb(getPool());
  db.insert(adCampaigns)
    .values({ name: 'campaign', end_at: new Date(Date.now() + 86400000) })
    .run();
  for (const event_type of ['rendered', 'rendered', 'viewable', 'click']) {
    db.insert(adEvents).values({ site_id: 1, campaign_id: 1, slot_key: 'home', event_type }).run();
  }
  db.insert(adEvents)
    .values({
      site_id: 1,
      campaign_id: 1,
      slot_key: 'old',
      event_type: 'rendered',
      created_at: new Date(0),
    })
    .run();
  const result = await (await performance(request(undefined, 'GET'))).json();
  assert.equal(result.expiring.length, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].rendered, 2);
  assert.equal(result.rows[0].viewable, 1);
  assert.equal(result.rows[0].clicks, 1);
});

test('更新公告或频控不回填创建时默认值，拒绝不安全的链接、无效时间和限额', () => {
  const announcement = { text: '维护通知' };
  assert.deepEqual(siteUpdateSchema.parse({ announcement }), { announcement });
  assert.ok(
    !siteUpdateSchema.safeParse({ announcement: { ...announcement, url: 'javascript:alert(1)' } })
      .success,
  );
  assert.ok(
    !siteUpdateSchema.safeParse({
      announcement: {
        ...announcement,
        start: '2026-12-14T01:00:00Z',
        end: '2026-12-14T00:00:00Z',
      },
    }).success,
  );
  const frequency_cap = { max_impressions: 1, window_minutes: 1440 };
  assert.deepEqual(adCampaignUpdateSchema.parse({ frequency_cap }), { frequency_cap });
  assert.deepEqual(adCampaignUpdateSchema.parse({ frequency_cap: null }), { frequency_cap: null });
  assert.ok(
    !adCampaignUpdateSchema.safeParse({ frequency_cap: { ...frequency_cap, window_minutes: 0 } })
      .success,
  );
});
