import { NextResponse } from 'next/server';
import { adCampaigns, adPlacements, createDb, eq } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { adCampaignUpdateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 更新广告投放(支持 enabled 上下线 / 排期 / 优先级)。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const campaignId = Number(id);
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = adCampaignUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const updated = await db
    .update(adCampaigns)
    .set({
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.target_url !== undefined ? { target_url: d.target_url ?? null } : {}),
      ...(d.creative !== undefined ? { creative: d.creative } : {}),
      ...(d.start_at !== undefined ? { start_at: d.start_at ? new Date(d.start_at) : null } : {}),
      ...(d.end_at !== undefined ? { end_at: d.end_at ? new Date(d.end_at) : null } : {}),
      ...(d.priority !== undefined ? { priority: d.priority } : {}),
      ...(d.weight !== undefined ? { weight: d.weight } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
    })
    .where(eq(adCampaigns.id, campaignId))
    .returning();

  const row = updated[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'ad_campaign.update',
    entity_type: 'ad_campaign',
    entity_id: row.id,
    after: { enabled: row.enabled, name: row.name },
    ip: clientIp(request),
  });

  return NextResponse.json(row);
}

/** 删除广告活动(级联检查:存在投放时拒绝,避免孤悬 placement)。 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const campaignId = Number(id);
  if (!Number.isInteger(campaignId) || campaignId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const existing = await db
    .select()
    .from(adCampaigns)
    .where(eq(adCampaigns.id, campaignId))
    .limit(1);
  if (!existing[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const placements = await db
    .select({ id: adPlacements.id })
    .from(adPlacements)
    .where(eq(adPlacements.campaign_id, campaignId))
    .limit(1);
  if (placements.length > 0) {
    return NextResponse.json(
      { error: 'campaign_has_placements', message: '该活动仍有关联投放,请先下线相关投放' },
      { status: 409 },
    );
  }

  await db.delete(adCampaigns).where(eq(adCampaigns.id, campaignId));

  await writeAudit({
    action: 'ad_campaign.delete',
    entity_type: 'ad_campaign',
    entity_id: campaignId,
    before: existing[0] as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}
