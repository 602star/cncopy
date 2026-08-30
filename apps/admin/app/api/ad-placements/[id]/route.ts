import { NextResponse } from 'next/server';
import { adPlacements, createDb, eq } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { adPlacementUpdateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 更新广告位投放(换活动/广告位/规则)。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const placementId = Number(id);
  if (!Number.isInteger(placementId) || placementId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = adPlacementUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const updated = await db
    .update(adPlacements)
    .set({
      ...(d.campaign_id !== undefined ? { campaign_id: d.campaign_id } : {}),
      ...(d.site_id !== undefined ? { site_id: d.site_id } : {}),
      ...(d.slot_key !== undefined ? { slot_key: d.slot_key } : {}),
      ...(d.page_rule !== undefined ? { page_rule: d.page_rule ?? null } : {}),
      ...(d.device_rule !== undefined ? { device_rule: d.device_rule ?? null } : {}),
    })
    .where(eq(adPlacements.id, placementId))
    .returning();

  const row = updated[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'ad_placement.update',
    entity_type: 'ad_placement',
    entity_id: row.id,
    after: { campaign_id: row.campaign_id, site_id: row.site_id, slot_key: row.slot_key },
    ip: clientIp(request),
  });

  return NextResponse.json(row);
}

/** 下线广告位(删除 placement,即停止在该 Site+Slot 投放)。 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const placementId = Number(id);
  if (!Number.isInteger(placementId) || placementId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const existing = await db
    .select()
    .from(adPlacements)
    .where(eq(adPlacements.id, placementId))
    .limit(1);
  if (!existing[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await db.delete(adPlacements).where(eq(adPlacements.id, placementId));

  await writeAudit({
    action: 'ad_placement.delete',
    entity_type: 'ad_placement',
    entity_id: placementId,
    before: existing[0] as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}
