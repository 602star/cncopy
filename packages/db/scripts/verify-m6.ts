import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { eq } from 'drizzle-orm';
import {
  createDb,
  createPool,
} from '../src/index';
import {
  createRedeemBatch,
  redeemCode,
  type RedeemOutcome,
} from '@cncopy/services';
import {
  downloadTickets,
  projects,
  redeemCodes,
  releaseAssets,
  releases,
  sites,
} from '../src/schema';
import { ErrorCode, RedeemScopeType } from '@cncopy/shared';

/**
 * M6 运行时验收(兑换码并发/事务/范围/TTL/无明文)。
 * 用法: pnpm --filter @cncopy/db verify:m6
 *
 * 使用内存 SQLite + 全量 migration,自包含;不依赖 seed 文件。
 */

const PEPPER = 'test-pepper';
const TICKET_SECRET = 'test-ticket-secret';

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  const ok = cond ? 'ok' : 'FAIL';
  console.log(`  [${ok}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

async function main(): Promise<void> {
  const pool = createPool(':memory:');
  const db = createDb(pool);

  const migrationsFolder = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../migrations',
  );
  migrate(db, { migrationsFolder });

  // ---- 准备租户与资产 ----
  const proj = await db
    .insert(projects)
    .values({ key: 'verify-m6', name: 'Verify M6' })
    .returning()
    .get();
  const site = await db
    .insert(sites)
    .values({ project_id: proj.id, domain: 'm6.example.cn', status: 'ACTIVE' })
    .returning()
    .get();
  const release = await db
    .insert(releases)
    .values({ project_id: proj.id, github_release_id: 9001, tag: 'v1.0.0' })
    .returning()
    .get();
  const asset = await db
    .insert(releaseAssets)
    .values({
      release_id: release.id,
      project_id: proj.id,
      github_asset_id: 7001,
      name: 'app-win64.zip',
      size: 123456,
      browser_download_url: 'https://github.com/x/y/releases/download/v1.0.0/app-win64.zip',
    })
    .returning()
    .get();

  function attempt(normalizedCode: string): RedeemOutcome {
    return redeemCode({
      db,
      projectId: proj.id,
      siteId: site.id,
      assetId: asset.id,
      normalizedCode,
      codePepper: PEPPER,
      ticketSecret: TICKET_SECRET,
    });
  }

  function makeBatch(quantity: number, maxUses: number | null, scopeType: RedeemScopeType, scopeId: number | null) {
    return createRedeemBatch({
      db,
      name: `batch-${quantity}-${maxUses ?? 'inf'}`,
      quantity,
      siteId: site.id,
      maxUses,
      validFrom: null,
      expiresAt: null,
      scopeType,
      scopeId,
      salesChannel: 'test',
      note: null,
      createdBy: 'verify-m6',
      codePepper: PEPPER,
    });
  }

  // ---- 1. max_uses=1 并发不超发(100 次尝试,恰 1 次成功) ----
  const b1 = makeBatch(1, 1, RedeemScopeType.ASSET, asset.id);
  const code1 = b1.codes[0]!;
  const normalized1 = code1.replace(/-/g, '');
  let okCount = 0;
  let limitCount = 0;
  for (let i = 0; i < 100; i += 1) {
    const r = attempt(normalized1);
    if (r.kind === 'ok') okCount += 1;
    else if (r.kind === 'error' && r.code === ErrorCode.REDEEM_LIMIT_REACHED) limitCount += 1;
  }
  check('max_uses=1 exactly 1 success', okCount === 1, `ok=${okCount}`);
  check('max_uses=1 rest are limit', limitCount === 99, `limit=${limitCount}`);

  // ---- 2. max_uses=5 恰 5 次成功 ----
  const b5 = makeBatch(1, 5, RedeemScopeType.ASSET, asset.id);
  const code5 = b5.codes[0]!.replace(/-/g, '');
  let ok5 = 0;
  for (let i = 0; i < 100; i += 1) {
    if (attempt(code5).kind === 'ok') ok5 += 1;
  }
  check('max_uses=5 exactly 5 success', ok5 === 5, `ok=${ok5}`);

  // ---- 3. 次数落库正确 ----
  const c1 = await db
    .select({ used_count: redeemCodes.used_count })
    .from(redeemCodes)
    .where(eq(redeemCodes.code_prefix, code1.replace(/-/g, '').slice(0, 8)));
  check('used_count persisted = 1', c1[0]?.used_count === 1, `used=${c1[0]?.used_count}`);

  // ---- 4. 过期码 ----
  const bExp = createRedeemBatch({
    db,
    name: 'expired',
    quantity: 1,
    siteId: site.id,
    maxUses: 1,
    validFrom: null,
    expiresAt: new Date('2020-01-01T00:00:00Z'),
    scopeType: RedeemScopeType.SITE,
    scopeId: null,
    salesChannel: null,
    note: null,
    createdBy: 'verify-m6',
    codePepper: PEPPER,
  });
  const rExp = attempt(bExp.codes[0]!.replace(/-/g, ''));
  check('expired code rejected', rExp.kind === 'error' && rExp.code === ErrorCode.REDEEM_EXPIRED, JSON.stringify(rExp));

  // ---- 5. 禁用码 ----
  const bDis = makeBatch(1, 1, RedeemScopeType.SITE, null);
  const disCode = bDis.codes[0]!.replace(/-/g, '');
  await db
    .update(redeemCodes)
    .set({ enabled: false })
    .where(eq(redeemCodes.code_prefix, disCode.slice(0, 8)));
  const rDis = attempt(disCode);
  check('disabled code rejected', rDis.kind === 'error' && rDis.code === ErrorCode.REDEEM_INVALID, JSON.stringify(rDis));

  // ---- 6. 范围不匹配:asset 码用于其它 asset ----
  const asset2 = await db
    .insert(releaseAssets)
    .values({
      release_id: release.id,
      project_id: proj.id,
      github_asset_id: 7002,
      name: 'app-linux.tgz',
      size: 222,
      browser_download_url: 'https://github.com/x/y/releases/download/v1.0.0/app-linux.tgz',
    })
    .returning()
    .get();
  const rScope = redeemCode({
    db,
    projectId: proj.id,
    siteId: site.id,
    assetId: asset2.id,
    normalizedCode: normalized1,
    codePepper: PEPPER,
    ticketSecret: TICKET_SECRET,
  });
  check(
    'scope mismatch rejected',
    rScope.kind === 'error' && rScope.code === ErrorCode.REDEEM_SCOPE_MISMATCH,
    JSON.stringify(rScope),
  );

  // ---- 7. 跨租户:其它 project 的 asset 不可用本 site 的码 ----
  const proj2 = await db
    .insert(projects)
    .values({ key: 'verify-m6-b', name: 'Verify M6 B' })
    .returning()
    .get();
  const rel2 = await db
    .insert(releases)
    .values({ project_id: proj2.id, github_release_id: 9002, tag: 'v2.0.0' })
    .returning()
    .get();
  const asset3 = await db
    .insert(releaseAssets)
    .values({
      release_id: rel2.id,
      project_id: proj2.id,
      github_asset_id: 7003,
      name: 'other.zip',
      size: 1,
      browser_download_url: 'https://github.com/a/b/releases/download/v2.0.0/other.zip',
    })
    .returning()
    .get();
  const rCross = redeemCode({
    db,
    projectId: proj.id,
    siteId: site.id,
    assetId: asset3.id,
    normalizedCode: normalized1,
    codePepper: PEPPER,
    ticketSecret: TICKET_SECRET,
  });
  check(
    'cross-tenant asset rejected',
    rCross.kind === 'error' && rCross.code === ErrorCode.ASSET_NOT_FOUND,
    JSON.stringify(rCross),
  );

  // ---- 8. 无明文入库 ----
  const allCodes = await db.select().from(redeemCodes);
  const allTickets = await db.select().from(downloadTickets);
  const plaintextLeaked = allCodes.some((c) => /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/.test(c.code_hash));
  check('redeem_codes.code_hash is HMAC hex (no plaintext)', !plaintextLeaked);
  check('download_tickets.token_hash is HMAC hex', allTickets.every((t) => /^[0-9a-f]{64}$/.test(t.token_hash)));
  const fullCodeStored = allCodes.some((c) => c.code_prefix.length > 8);
  check('code_prefix truncated (<=8 chars)', !fullCodeStored);

  // ---- 9. Ticket TTL ----
  const bTtl = makeBatch(1, 1, RedeemScopeType.SITE, null);
  const before = Date.now();
  const rTtl = attempt(bTtl.codes[0]!.replace(/-/g, ''));
  const after = Date.now();
  if (rTtl.kind === 'ok') {
    const delta = rTtl.expiresAt.getTime() - before;
    check('ticket TTL ≈ 10min', delta >= 10 * 60 * 1000 - 2000 && delta <= 10 * 60 * 1000 + 2000, `delta=${delta}`);
    check('ticket created', rTtl.ticket.length >= 32, `len=${rTtl.ticket.length}`);
  } else {
    check('ticket TTL', false, JSON.stringify(rTtl));
  }
  void after;

  console.log(failures === 0 ? '\nM6 acceptance: PASS' : `\nM6 acceptance: ${failures} FAILURE(S)`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
