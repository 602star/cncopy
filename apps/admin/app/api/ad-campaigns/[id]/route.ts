import { adCampaigns, adPlacements, eq } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { adCampaignUpdateSchema } from '@/lib/validation';
import { conflict, defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** 更新广告投放(支持 enabled 上下线 / 排期 / 优先级)。 */
export const PATCH = defineIdApi({
  positive: true,
  body: adCampaignUpdateSchema,
  handler: async ({ db, ip }, id, d) => {
    const updated = await db
      .update(adCampaigns)
      .set({
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.target_url !== undefined ? { target_url: d.target_url ?? null } : {}),
        ...(d.creative !== undefined ? { creative: d.creative } : {}),
        ...(d.start_at !== undefined ? { start_at: d.start_at ? new Date(d.start_at) : null } : {}),
        ...(d.end_at !== undefined ? { end_at: d.end_at ? new Date(d.end_at) : null } : {}),
        ...(d.priority !== undefined ? { priority: d.priority } : {}),
        ...(d.frequency_cap !== undefined ? { frequency_cap: d.frequency_cap } : {}),
        ...(d.weight !== undefined ? { weight: d.weight } : {}),
        ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
      })
      .where(eq(adCampaigns.id, id))
      .returning();

    const row = updated[0];
    if (!row) return notFound();

    await writeAudit({
      action: 'ad_campaign.update',
      entity_type: 'ad_campaign',
      entity_id: row.id,
      after: { enabled: row.enabled, name: row.name },
      ip,
    });

    return ok(row);
  },
});

/** 删除广告活动(级联检查:存在投放时拒绝,避免孤悬 placement)。 */
export const DELETE = defineIdApi({
  positive: true,
  handler: async ({ db, ip }, id) => {
    const existing = await db.select().from(adCampaigns).where(eq(adCampaigns.id, id)).limit(1);
    if (!existing[0]) return notFound();

    const placements = await db
      .select({ id: adPlacements.id })
      .from(adPlacements)
      .where(eq(adPlacements.campaign_id, id))
      .limit(1);
    if (placements.length > 0) {
      return conflict('campaign_has_placements', '该活动仍有关联投放,请先下线相关投放');
    }

    await db.delete(adCampaigns).where(eq(adCampaigns.id, id));

    await writeAudit({
      action: 'ad_campaign.delete',
      entity_type: 'ad_campaign',
      entity_id: id,
      before: existing[0] as unknown as Record<string, unknown>,
      ip,
    });

    return ok({ ok: true });
  },
});
