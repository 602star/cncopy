import { NextResponse } from 'next/server';
import { createDb, inArray, redeemCodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** POST /api/redeem-codes/batch-status — 批量启用/禁用兑换码。body: { ids: number[], enabled: boolean } */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = (await request.json().catch(() => null)) as { ids?: unknown; enabled?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter((v): v is number => Number.isInteger(v) && (v as number) > 0)
    : [];
  const enabled = body?.enabled;

  if (ids.length === 0) {
    return NextResponse.json({ error: 'validation_failed', message: 'ids 必须为非空数组' }, { status: 400 });
  }
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ error: 'validation_failed', message: 'enabled 必须为布尔值' }, { status: 400 });
  }
  if (ids.length > 500) {
    return NextResponse.json({ error: 'validation_failed', message: '单次最多批量操作 500 个兑换码' }, { status: 400 });
  }

  const db = createDb(getPool());
  const updated = await db
    .update(redeemCodes)
    .set({ enabled })
    .where(inArray(redeemCodes.id, ids))
    .returning({ id: redeemCodes.id });

  await writeAudit({
    action: 'redeem_code.batch_status',
    entity_type: 'redeem_code',
    after: { ids, enabled, count: updated.length },
    ip: clientIp(request),
  });

  return NextResponse.json({ updated: updated.length, ids: updated.map((r) => r.id) });
}
