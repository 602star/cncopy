import { NextResponse } from 'next/server';
import { createDb, createRedeemBatch, eq, redeemBatches, redeemCodes, sql } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { redeemBatchCreateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  // 聚合每个批次的已用量与启用数,列表页直接展示兑换进度。
  const list = await db
    .select({
      id: redeemBatches.id,
      name: redeemBatches.name,
      quantity: redeemBatches.quantity,
      sales_channel: redeemBatches.sales_channel,
      note: redeemBatches.note,
      created_at: redeemBatches.created_at,
      used_count: sql<number>`COALESCE(SUM(${redeemCodes.used_count}), 0)`,
      enabled_count: sql<number>`COALESCE(SUM(CASE WHEN ${redeemCodes.enabled} = 1 THEN 1 ELSE 0 END), 0)`,
    })
    .from(redeemBatches)
    .leftJoin(redeemCodes, eq(redeemCodes.batch_id, redeemBatches.id))
    .groupBy(redeemBatches.id)
    .orderBy(redeemBatches.id);
  return NextResponse.json({ batches: list });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = redeemBatchCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const pepper = process.env.REDEEM_CODE_PEPPER;
  if (!pepper) {
    return NextResponse.json({ error: 'redeem_pepper_unconfigured' }, { status: 503 });
  }

  const d = parsed.data;
  const db = createDb(getPool());

  // 完整明文只在本次返回一次;之后后台仅能看到 prefix。
  const result = createRedeemBatch({
    db,
    name: d.name,
    quantity: d.quantity,
    siteId: d.site_id,
    maxUses: d.max_uses ?? null,
    validFrom: d.valid_from ? new Date(d.valid_from) : null,
    expiresAt: d.expires_at ? new Date(d.expires_at) : null,
    scopeType: d.scope_type,
    scopeId: d.scope_id ?? null,
    codePrefix: d.code_prefix ?? null,
    salesChannel: d.sales_channel ?? null,
    note: d.note ?? null,
    createdBy: 'admin',
    codePepper: pepper,
  });

  await writeAudit({
    action: 'redeem_batch.create',
    entity_type: 'redeem_batch',
    entity_id: result.batchId,
    after: {
      name: d.name,
      quantity: d.quantity,
      site_id: d.site_id,
      max_uses: d.max_uses ?? null,
      scope_type: d.scope_type,
      scope_id: d.scope_id ?? null,
    },
    ip: clientIp(request),
  });

  return NextResponse.json({ batch_id: result.batchId, codes: result.codes }, { status: 201 });
}
