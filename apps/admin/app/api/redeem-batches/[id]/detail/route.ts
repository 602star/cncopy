import { NextResponse } from 'next/server';
import { createDb, eq, redeemBatches, redeemCodes, sites, releases, releaseAssets, sql } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * GET /api/redeem-batches/[id]/detail
 * 批次详情 + 码列表(含 scope 解析:将 scope_type + scope_id 映射为人类可读名称)。
 * 绝不返回完整明文码(§21.3)。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const batchId = Number(id);
  if (!Number.isInteger(batchId) || batchId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const batch = await db
    .select()
    .from(redeemBatches)
    .where(eq(redeemBatches.id, batchId))
    .limit(1);
  if (!batch[0]) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const codes = await db
    .select({
      id: redeemCodes.id,
      code_prefix: redeemCodes.code_prefix,
      max_uses: redeemCodes.max_uses,
      used_count: redeemCodes.used_count,
      valid_from: redeemCodes.valid_from,
      expires_at: redeemCodes.expires_at,
      scope_type: redeemCodes.scope_type,
      scope_id: redeemCodes.scope_id,
      enabled: redeemCodes.enabled,
      site_id: redeemCodes.site_id,
    })
    .from(redeemCodes)
    .where(eq(redeemCodes.batch_id, batchId))
    .orderBy(redeemCodes.id);

  // 聚合 scope_id 按 scope_type 分组，批量解析
  const siteIds: number[] = [];
  const releaseIds: number[] = [];
  const assetIds: number[] = [];

  for (const c of codes) {
    if (!c.scope_id) continue;
    switch (c.scope_type) {
      case 'site':
        siteIds.push(c.scope_id);
        break;
      case 'release':
        releaseIds.push(c.scope_id);
        break;
      case 'asset':
        assetIds.push(c.scope_id);
        break;
    }
  }

  // 批量解析
  const siteMap = new Map<number, string>();
  const releaseMap = new Map<number, string>();
  const assetMap = new Map<number, string>();

  if (siteIds.length > 0) {
    const rows = await db
      .select({ id: sites.id, domain: sites.domain })
      .from(sites)
      .where(sql`${sites.id} IN (${sql.join(siteIds.map((n) => sql`${n}`), sql`,`)})`);
    for (const r of rows) siteMap.set(r.id, r.domain);
  }

  if (releaseIds.length > 0) {
    const rows = await db
      .select({ id: releases.id, tag: releases.tag })
      .from(releases)
      .where(sql`${releases.id} IN (${sql.join(releaseIds.map((n) => sql`${n}`), sql`,`)})`);
    for (const r of rows) releaseMap.set(r.id, r.tag);
  }

  if (assetIds.length > 0) {
    const rows = await db
      .select({ id: releaseAssets.id, name: releaseAssets.name })
      .from(releaseAssets)
      .where(sql`${releaseAssets.id} IN (${sql.join(assetIds.map((n) => sql`${n}`), sql`,`)})`);
    for (const r of rows) assetMap.set(r.id, r.name);
  }

  // 解析 scope 名称
  const scopeLabel: Record<string, string> = {
    site: '站点',
    release: 'Release',
    asset: '资产',
    product: '产品',
  };

  const codesWithScope = codes.map((c) => {
    let scopeName: string | null = null;
    if (c.scope_id) {
      switch (c.scope_type) {
        case 'site':
          scopeName = siteMap.get(c.scope_id) ?? `site:${c.scope_id}`;
          break;
        case 'release':
          scopeName = releaseMap.get(c.scope_id) ?? `release:${c.scope_id}`;
          break;
        case 'asset':
          scopeName = assetMap.get(c.scope_id) ?? `asset:${c.scope_id}`;
          break;
        default:
          scopeName = `${c.scope_type}:${c.scope_id}`;
      }
    }
    return {
      ...c,
      scope_label: scopeLabel[c.scope_type] ?? c.scope_type,
      scope_name: scopeName,
    };
  });

  return NextResponse.json({ batch: batch[0], codes: codesWithScope });
}