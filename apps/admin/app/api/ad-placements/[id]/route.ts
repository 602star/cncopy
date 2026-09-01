import { adPlacements, eq } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { adPlacementUpdateSchema } from '@/lib/validation';
import { defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** 更新广告位投放(换活动/广告位/规则)。 */
export const PATCH = defineIdApi({
  positive: true,
  body: adPlacementUpdateSchema,
  handler: async ({ db, ip }, id, d) => {
    const updated = await db
      .update(adPlacements)
      .set({
        ...(d.campaign_id !== undefined ? { campaign_id: d.campaign_id } : {}),
        ...(d.site_id !== undefined ? { site_id: d.site_id } : {}),
        ...(d.slot_key !== undefined ? { slot_key: d.slot_key } : {}),
        ...(d.page_rule !== undefined ? { page_rule: d.page_rule ?? null } : {}),
        ...(d.device_rule !== undefined ? { device_rule: d.device_rule ?? null } : {}),
      })
      .where(eq(adPlacements.id, id))
      .returning();

    const row = updated[0];
    if (!row) return notFound();

    await writeAudit({
      action: 'ad_placement.update',
      entity_type: 'ad_placement',
      entity_id: row.id,
      after: { campaign_id: row.campaign_id, site_id: row.site_id, slot_key: row.slot_key },
      ip,
    });

    return ok(row);
  },
});

/** 下线广告位(删除 placement,即停止在该 Site+Slot 投放)。 */
export const DELETE = defineIdApi({
  positive: true,
  handler: async ({ db, ip }, id) => {
    const existing = await db.select().from(adPlacements).where(eq(adPlacements.id, id)).limit(1);
    if (!existing[0]) return notFound();

    await db.delete(adPlacements).where(eq(adPlacements.id, id));

    await writeAudit({
      action: 'ad_placement.delete',
      entity_type: 'ad_placement',
      entity_id: id,
      before: existing[0] as unknown as Record<string, unknown>,
      ip,
    });

    return ok({ ok: true });
  },
});
