import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { normalizeCode } from '@cncopy/shared';
import * as schema from '@cncopy/db/schema';
import { createRedeemBatch, redeemCode, inspectRedeemCode, InvalidRedeemScope } from './redeem';

/** db 包的 migrations 目录（本包测试依赖 @cncopy/db 的全量 migration）。 */
const MIGRATIONS_FOLDER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'db',
  'migrations',
);

/** 每个测试独立内存库,避免用例间数据串扰。 */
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
      size: 100,
      browser_download_url: 'http://cdn.example.com/app.exe',
    })
    .run();
}

test('createRedeemBatch: 分块批量插入,返回带前缀的明文码', () => {
  const db = makeDb();
  db.insert(schema.projects).values({ key: 'p1', name: 'P1' }).run();
  db.insert(schema.sites).values({ project_id: 1, domain: 'a.example.com' }).run();

  // 2500 > CHUNK(1000),触发多块插入路径。
  const result = createRedeemBatch({
    db,
    name: 'batch',
    quantity: 2500,
    siteId: 1,
    maxUses: 1,
    validFrom: null,
    expiresAt: null,
    scopeType: 'site',
    scopeId: null,
    codePrefix: 'VIP',
    salesChannel: null,
    note: null,
    createdBy: null,
    codePepper: 'pepper',
  });

  assert.equal(result.codes.length, 2500);
  assert.match(result.codes[0] as string, /^VIP-/);
  const count = db.select({ id: schema.redeemCodes.id }).from(schema.redeemCodes).all().length;
  assert.equal(count, 2500);
});

test('redeemCode: product scope 跨站点兑换成功', () => {
  const db = makeDb();
  seedTenant(db);

  // product 级码绑定 site1,但授权范围为整个项目(scope_id = projectId = 1)。
  const created = createRedeemBatch({
    db,
    name: 'b',
    quantity: 1,
    siteId: 1,
    maxUses: 1,
    validFrom: null,
    expiresAt: null,
    scopeType: 'product',
    scopeId: 1,
    codePrefix: null,
    salesChannel: null,
    note: null,
    createdBy: null,
    codePepper: 'pepper',
  });

  // 用 site2(同项目另一站点)兑换,应成功——product 跨站语义。
  const outcome = redeemCode({
    db,
    projectId: 1,
    siteId: 2,
    assetId: 1,
    normalizedCode: normalizeCode(created.codes[0]),
    codePepper: 'pepper',
    ticketSecret: 'ticket-secret',
  });
  assert.equal(outcome.kind, 'ok');
});

test('redeemCode: site scope 跨站点兑换被拒', () => {
  const db = makeDb();
  seedTenant(db);

  // site 级码绑定 site1,应受 site_id 约束。
  const created = createRedeemBatch({
    db,
    name: 'b',
    quantity: 1,
    siteId: 1,
    maxUses: 1,
    validFrom: null,
    expiresAt: null,
    scopeType: 'site',
    scopeId: 1,
    codePrefix: null,
    salesChannel: null,
    note: null,
    createdBy: null,
    codePepper: 'pepper',
  });

  const outcome = redeemCode({
    db,
    projectId: 1,
    siteId: 2,
    assetId: 1,
    normalizedCode: normalizeCode(created.codes[0]),
    codePepper: 'pepper',
    ticketSecret: 'ticket-secret',
  });
  assert.equal(outcome.kind, 'error');
  if (outcome.kind === 'error') assert.equal(outcome.code, 'REDEEM_SCOPE_MISMATCH');
});

test('redeemCode: 同一 max_uses=1 码重复兑换,恰好一次成功(原子门闩不变量)', () => {
  const db = makeDb();
  seedTenant(db);

  const created = createRedeemBatch({
    db,
    name: 'b',
    quantity: 1,
    siteId: 1,
    maxUses: 1,
    validFrom: null,
    expiresAt: null,
    scopeType: 'site',
    scopeId: 1,
    codePrefix: null,
    salesChannel: null,
    note: null,
    createdBy: null,
    codePepper: 'pepper',
  });

  const code = normalizeCode(created.codes[0]);
  const wrap = () =>
    redeemCode({
      db,
      projectId: 1,
      siteId: 1,
      assetId: 1,
      normalizedCode: code,
      codePepper: 'pepper',
      ticketSecret: 'test-secret',
    });

  // better-sqlite3 同步单写者,天然串行;这里顺序重放以验证「条件 UPDATE 门闩」的
  // 原子不变量:无论多少次调用,恰好一次 ok,其余 REDEEM_LIMIT_REACHED。
  // 真并发不超发由 Go 网关侧 -race 与事务隔离保证,此测试锁住 services 层的语义正确性。
  const results = Array.from({ length: 20 }, () => wrap());
  const okCount = results.filter((r) => r.kind === 'ok').length;
  assert.equal(okCount, 1, `expected exactly 1 success, got ${okCount}`);
  for (const r of results) {
    if (r.kind === 'ok') continue;
    assert.equal(r.code, 'REDEEM_LIMIT_REACHED');
  }
});

test('redeem retry with same idempotency key returns encrypted original ticket without extra debit', () => {
  const db = makeDb(); seedTenant(db);
  const batch = createRedeemBatch({ db, name: 'replay', quantity: 1, siteId: 1, maxUses: 1,
    validFrom: null, expiresAt: null, scopeType: 'site', scopeId: 1, codePrefix: null,
    salesChannel: null, note: null, createdBy: null, codePepper: 'pepper' });
  const input = { db, projectId: 1, siteId: 1, assetId: 1, normalizedCode: normalizeCode(batch.codes[0]),
    codePepper: 'pepper', ticketSecret: 'replay-secret', requestKey: 'random-request-key-at-least-20' };
  const first = redeemCode(input);
  const replay = redeemCode(input);
  assert.equal(first.kind, 'ok'); assert.equal(replay.kind, 'ok');
  if (first.kind !== 'ok' || replay.kind !== 'ok') return;
  assert.equal(first.ticket, replay.ticket);
  assert.equal(replay.replayed, true);
  assert.equal(replay.expiresAt.toISOString(), first.expiresAt.toISOString());
  assert.equal(db.select().from(schema.redeemCodes).get()?.used_count, 1);
  assert.equal(db.select().from(schema.downloadTickets).all().length, 1);
  const stored = db.select().from(schema.ticketIssueReplays).get()!;
  assert.equal(stored.response_ciphertext.includes(first.ticket), false);
  assert.equal(JSON.stringify(stored).includes(input.normalizedCode), false);
  assert.throws(() => redeemCode({ ...input, siteId: 2 }), /IDEMPOTENCY_CONFLICT/);
  assert.equal(db.select().from(schema.downloadTickets).all().length, 1);
});

test('专用发卡批次不导出明文，重试只发同一码，手工批次及跨站请求不可分配', async () => {
  const { issueCard } = await import('./card-issuance');
  const db = makeDb();
  seedTenant(db);
  const options = {
    db, siteId: 1, name: 'api', quantity: 2, maxUses: 1, validFrom: null, expiresAt: null,
    scopeType: 'site' as const, scopeId: null, salesChannel: null, note: null, createdBy: null,
    codePepper: 'pepper', codePrefix: 'api',
  };
  const secret = 'test-only'.repeat(5);
  const manual = createRedeemBatch(options);
  const batch = createRedeemBatch({ ...options, cardSecret: secret });
  assert.deepEqual(batch.codes, []);
  const input = { siteId: 1, batchId: batch.batchId, orderId: 'o1', key: 'k1', secret, pepper: 'pepper' };
  assert.equal(issueCard(db, { ...input, batchId: manual.batchId }).error, 'out_of_stock');
  assert.equal(issueCard(db, { ...input, siteId: 2 }).error, 'out_of_stock');
  assert.equal(issueCard(db, { ...input, secret: 'bad' }).error, 'key_mismatch');
  const first = issueCard(db, input);
  assert.match(first.code!, /^API-/);
  assert.equal(redeemCode({
    db, siteId: 1, projectId: 1, assetId: 1, normalizedCode: normalizeCode(first.code),
    codePepper: 'pepper', ticketSecret: 'ticket-secret',
  }).kind, 'ok');
  assert.deepEqual(issueCard(db, input), first);
  assert.equal(issueCard(db, { ...input, orderId: 'o2' }).error, 'order_conflict');
  assert.equal(issueCard(db, { ...input, key: 'k2' }).error, 'order_conflict');
  const second = issueCard(db, { ...input, orderId: 'o2', key: 'k2' });
  assert.ok(second.code && second.code !== first.code);
  assert.equal(issueCard(db, { ...input, orderId: 'o3', key: 'k3' }).error, 'out_of_stock');
});

test('签名绑定站点、批次、时间戳、幂等键和原始请求体', async () => {
  const { verifyCardRequest } = await import('./card-issuance');
  const { createHmac } = await import('node:crypto');
  const secret = 'secret';
  const batchKey = createHmac('sha256', secret).update('issue-v1:1:2').digest('hex');
  const signature = createHmac('sha256', batchKey).update('1800000000\nabc\n{}').digest('hex');
  const args = { secret, siteId: 1, batchId: 2, key: 'abc', signature, timestamp: '1800000000', body: '{}' };
  const now = 1800000000000;
  assert.ok(verifyCardRequest(args, now));
  assert.ok(!verifyCardRequest(args, now + 300001));
  for (const patch of [{ siteId: 2 }, { batchId: 3 }, { key: 'abd' }, { body: '{ }' }, { signature: '0' }]) {
    assert.ok(!verifyCardRequest({ ...args, ...patch }, now));
  }
});

test('发码在创建批次前验证站点、项目、版本与文件归属，余量查询匹配当前文件', () => {
  const db = makeDb();
  seedTenant(db);
  db.insert(schema.projects).values({ key: 'p2', name: 'Other' }).run();
  db.insert(schema.sites).values({ project_id: 2, domain: 'c.example.com' }).run();
  db.insert(schema.releases).values({ project_id: 1, tag: 'v2' }).run();
  db.insert(schema.releaseAssets).values({ project_id: 1, release_id: 2, name: 'other.exe',
    size: 50, browser_download_url: 'https://cdn.example.com/other.exe' }).run();
  const base = { db, name: 'check', quantity: 1, siteId: 3, maxUses: 2, scopeId: 1,
    validFrom: null, expiresAt: null, salesChannel: null, note: null, createdBy: null, codePepper: 'test' };
  for (const scopeType of ['site','release','asset','product'] as const) {
    assert.throws(() => createRedeemBatch({ ...base, scopeType }), InvalidRedeemScope);
  }
  assert.throws(() => createRedeemBatch({ ...base, siteId: 2, scopeType: 'site' }), InvalidRedeemScope);
  assert.equal(db.select().from(schema.redeemBatches).all().length, 0);
  for (const scopeType of ['asset', 'release'] as const) {
    const { codes } = createRedeemBatch({ ...base, siteId: 1, scopeType });
    for (const assetId of [1, 2]) {
      const result = inspectRedeemCode({ ...base, siteId: 1, normalizedCode: normalizeCode(codes[0]), assetId });
      assert.equal(result.kind, 'ok');
      if (result.kind === 'ok') {
        assert.equal(result.applicable, assetId === 1);
        assert.equal(result.remainingUses, 2);
      }
    }
  }
});
