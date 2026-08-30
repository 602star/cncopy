import { NextResponse } from 'next/server';
import { createDb, eq, redeemCodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** PATCH /api/redeem-codes/[id] — 启用/禁用单个兑换码。 */
export async function PATCH(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const codeId = Number(id);
  if (!Number.isInteger(codeId) || codeId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const enabled = (body as { enabled?: unknown } | null)?.enabled;
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ error: 'validation_failed', message: 'enabled 必须为布尔值' }, { status: 400 });
  }

  const db = createDb(getPool());
  const existing = await db.select().from(redeemCodes).where(eq(redeemCodes.id, codeId)).limit(1);
  if (!existing[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const updated = await db
    .update(redeemCodes)
    .set({ enabled })
    .where(eq(redeemCodes.id, codeId))
    .returning();

  const row = updated[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'redeem_code.toggle',
    entity_type: 'redeem_code',
    entity_id: codeId,
    before: { enabled: existing[0].enabled },
    after: { enabled: row.enabled },
    ip: clientIp(request),
  });

  return NextResponse.json(row);
}
