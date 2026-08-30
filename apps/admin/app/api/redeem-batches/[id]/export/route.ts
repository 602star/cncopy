import { NextResponse } from 'next/server';
import { createDb, eq, redeemBatches, redeemCodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

const SCOPE_LABEL: Record<string, string> = {
  site: '站点',
  release: 'Release',
  asset: '资产',
  product: '产品',
};

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * GET /api/redeem-batches/[id]/export
 * 导出批次码 CSV。明文码只在生成时一次性返回,已入库仅能导出前缀+状态(§21.3)。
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
  const batch = await db.select().from(redeemBatches).where(eq(redeemBatches.id, batchId)).limit(1);
  if (!batch[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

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
    })
    .from(redeemCodes)
    .where(eq(redeemCodes.batch_id, batchId))
    .orderBy(redeemCodes.id);

  const header = ['ID', '前缀', '已用', '可用次数', '状态', 'Scope 类型', 'Scope ID', '生效时间', '过期时间'];
  const rows = codes.map((c) => [
    c.id,
    c.code_prefix,
    c.used_count,
    c.max_uses ?? '不限',
    c.enabled ? (c.max_uses != null && c.used_count >= c.max_uses ? '已耗尽' : '活跃') : '已禁用',
    SCOPE_LABEL[c.scope_type] ?? c.scope_type,
    c.scope_id ?? '',
    c.valid_from ? new Date(c.valid_from).toISOString() : '',
    c.expires_at ? new Date(c.expires_at).toISOString() : '',
  ]);

  const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const filename = `redeem-batch-${batchId}.csv`;

  await writeAudit({
    action: 'redeem_batch.export',
    entity_type: 'redeem_batch',
    entity_id: batchId,
    after: { count: codes.length },
    ip: clientIp(request),
  });

  return new NextResponse(`\uFEFF${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
