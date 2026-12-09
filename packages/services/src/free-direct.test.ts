import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { eq, SETTINGS_KEYS } from '@cncopy/db';
import * as schema from '@cncopy/db/schema';
import { ErrorCode } from '@cncopy/shared';
import {
  hashVisitorIdentity,
  issueFreeDirectTicket,
  readFreeDirectConfig,
  type FreeDirectConfig,
} from './free-direct';

const MIGRATIONS_FOLDER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'db',
  'migrations',
);

const PEPPER = 'test-pepper-secret';
const TICKET_SECRET = 'test-ticket-secret';

function makeDb() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db;
}

function seedTenant(db: ReturnType<typeof makeDb>) {
  db.insert(schema.projects).values({ key: 'p1', name: 'Project One' }).run();
  db.insert(schema.sites).values({ project_id: 1, domain: 'a.example.com' }).run();
  db.insert(schema.sites).values({ project_id: 1, domain: 'b.example.com' }).run();
  db.insert(schema.releases).values({ project_id: 1, tag: 'v1.0.0' }).run();
  db.insert(schema.releaseAssets)
    .values({
      release_id: 1,
      project_id: 1,
      name: 'app.exe',
      size: 20 * 1024 * 1024, // 20 MB
      browser_download_url: 'http://cdn.example.com/app.exe',
    })
    .run();
}

function baseConfig(overrides: Partial<FreeDirectConfig> = {}): FreeDirectConfig {
  return {
    enabled: true,
    windowDays: 7,
    maxUses: 1,
    ipMaxUses: 3,
    scope: 'global',
    maxFileMb: 0,
    turnstileEnabled: false,
    turnstileSiteKey: '',
    turnstileSecretKey: '',
    ...overrides,
  };
}

test('readFreeDirectConfig: 默认关闭、多站全局、7天1次、单IP兜底3次', () => {
  const db = makeDb();
  const cfg = readFreeDirectConfig(db);
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.scope, 'global');
  assert.equal(cfg.windowDays, 7);
  assert.equal(cfg.maxUses, 1);
  assert.equal(cfg.ipMaxUses, 3);

  db.insert(schema.settings)
    .values([
      { key: SETTINGS_KEYS.FREE_DIRECT_ENABLED, value: 'true' },
      { key: SETTINGS_KEYS.FREE_DIRECT_WINDOW_DAYS, value: '30' },
      { key: SETTINGS_KEYS.FREE_DIRECT_MAX_USES, value: '2' },
      { key: SETTINGS_KEYS.FREE_DIRECT_SCOPE, value: 'site' },
    ])
    .run();

  const updated = readFreeDirectConfig(db);
  assert.equal(updated.enabled, true);
  assert.equal(updated.windowDays, 30);
  assert.equal(updated.maxUses, 2);
  assert.equal(updated.scope, 'site');
});

test('issueFreeDirectTicket: 未开启时返回 FREE_DIRECT_DISABLED', () => {
  const db = makeDb();
  seedTenant(db);
  const res = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'v1'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp1'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '203.0.113.5'),
    ticketSecret: TICKET_SECRET,
    config: baseConfig({ enabled: false }),
  });
  assert.equal(res.kind, 'error');
  assert.equal(res.code, ErrorCode.FREE_DIRECT_DISABLED);
});

test('issueFreeDirectTicket: 多站全局默认 7 天 1 次，跨站共享额度，过期后自动恢复', () => {
  const db = makeDb();
  seedTenant(db);
  const t0 = new Date('2026-01-01T00:00:00Z');
  const vid = hashVisitorIdentity(PEPPER, 'vid', 'v1');
  const fp = hashVisitorIdentity(PEPPER, 'fp', 'fp1');
  const ip = hashVisitorIdentity(PEPPER, 'ip', '203.0.113.5');

  const first = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: vid,
    fpHash: fp,
    ipHash: ip,
    ticketSecret: TICKET_SECRET,
    config: baseConfig(),
    now: t0,
  });
  assert.equal(first.kind, 'ok');
  assert.equal(first.remaining, 0);

  // 验证 download_tickets.code_id 为 NULL
  const ticketRow = db
    .select()
    .from(schema.downloadTickets)
    .where(eq(schema.downloadTickets.id, first.ticketId))
    .get();
  assert.equal(ticketRow?.code_id, null);

  // 同访客切到站点 2（global 模式下共享额度，应被拒绝）
  const second = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 2,
    assetId: 1,
    visitorIdHash: vid,
    fpHash: fp,
    ipHash: ip,
    ticketSecret: TICKET_SECRET,
    config: baseConfig({ scope: 'global' }),
    now: new Date(t0.getTime() + 3600_000),
  });
  assert.equal(second.kind, 'error');
  assert.equal(second.code, ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED);
  assert.equal(second.nextAvailableAt?.getTime(), t0.getTime() + 7 * 86_400_000);

  // 切换为 site 模式：站点 2 独立额度，应允许
  const siteScoped = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 2,
    assetId: 1,
    visitorIdHash: vid,
    fpHash: fp,
    ipHash: ip,
    ticketSecret: TICKET_SECRET,
    config: baseConfig({ scope: 'site' }),
    now: new Date(t0.getTime() + 3600_000),
  });
  assert.equal(siteScoped.kind, 'ok');

  // 超过 7 天后，站点 1 再次允许
  const afterWindow = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: vid,
    fpHash: fp,
    ipHash: ip,
    ticketSecret: TICKET_SECRET,
    config: baseConfig({ scope: 'global' }),
    now: new Date(t0.getTime() + 7 * 86_400_000 + 3601_000),
  });
  assert.equal(afterWindow.kind, 'ok');
});

test('issueFreeDirectTicket: 防清 Cookie / 防换 IP / 同 IP 兜底上限 / 缺指纹降级', () => {
  const db = makeDb();
  seedTenant(db);
  const now = new Date('2026-02-01T00:00:00Z');
  const cfg = baseConfig({ maxUses: 1, ipMaxUses: 2 });

  // 1. 首次领取成功
  const r1 = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-1'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp-1'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.10'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(r1.kind, 'ok');

  // 2. 清 Cookie + 换 IP，但同指纹 fp-1 → 拦截
  const sameFp = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-new'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp-1'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.99'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(sameFp.kind, 'error');
  assert.equal(sameFp.code, ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED);

  // 3. 保留 Cookie，换指纹 + 换 IP → 拦截
  const sameCookie = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-1'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp-other'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.88'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(sameCookie.kind, 'error');
  assert.equal(sameCookie.code, ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED);

  // 4. 同出口 IP 下另一台真实设备（新 Cookie + 新指纹）→ 在 ipMaxUses=2 内放行
  const secondDevice = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-2'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp-2'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.10'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(secondDevice.kind, 'ok');

  // 5. 同出口 IP 第 3 次（超过 ipMaxUses=2）→ 拦截
  const thirdDevice = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-3'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp-3'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.10'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(thirdDevice.kind, 'error');
  assert.equal(thirdDevice.code, ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED);

  // 6. 故意不传指纹（fpHash=null）：即使 ipMaxUses=2，该新 IP 也按严格 maxUses=1 限制
  const noFp1 = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-nf1'),
    fpHash: null,
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.77'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(noFp1.kind, 'ok');
  const noFp2 = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'vid-nf2'),
    fpHash: null,
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '198.51.100.77'),
    ticketSecret: TICKET_SECRET,
    config: cfg,
    now,
  });
  assert.equal(noFp2.kind, 'error');
  assert.equal(noFp2.code, ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED);
});

test('issueFreeDirectTicket: 超过 maxFileMb 返回 FREE_DIRECT_FILE_TOO_LARGE', () => {
  const db = makeDb();
  seedTenant(db);
  const res = issueFreeDirectTicket({
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1, // 20 MB
    visitorIdHash: hashVisitorIdentity(PEPPER, 'vid', 'v1'),
    fpHash: hashVisitorIdentity(PEPPER, 'fp', 'fp1'),
    ipHash: hashVisitorIdentity(PEPPER, 'ip', '203.0.113.5'),
    ticketSecret: TICKET_SECRET,
    config: baseConfig({ maxFileMb: 10 }),
  });
  assert.equal(res.kind, 'error');
  assert.equal(res.code, ErrorCode.FREE_DIRECT_FILE_TOO_LARGE);
  assert.equal(res.maxFileMb, 10);
});

test('free ticket network retry reuses original grant even if first visitor cookie was lost', () => {
  const db = makeDb(); seedTenant(db);
  const input = { db, projectId: 1, siteId: 1, assetId: 1, visitorIdHash: 'first-visitor',
    fpHash: 'fingerprint', ipHash: 'same-ip', ticketSecret: TICKET_SECRET, config: baseConfig(),
    requestKey: 'free-random-request-key-at-least-20' };
  const first = issueFreeDirectTicket(input);
  const retry = issueFreeDirectTicket({ ...input, visitorIdHash: 'new-visitor-after-lost-response' });
  assert.equal(first.kind, 'ok'); assert.equal(retry.kind, 'ok');
  if (first.kind !== 'ok' || retry.kind !== 'ok') return;
  assert.equal(first.ticket, retry.ticket);
  assert.equal(retry.replayed, true);
  assert.equal(db.select().from(schema.freeQuotaGrants).all().length, 1);
  assert.throws(() => issueFreeDirectTicket({ ...input, assetId: 2 }), /IDEMPOTENCY_CONFLICT/);
});
