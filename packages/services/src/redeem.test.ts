import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { normalizeCode } from '@cncopy/shared';
import * as schema from '@cncopy/db/schema';
import { createRedeemBatch, redeemCode } from './redeem';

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
