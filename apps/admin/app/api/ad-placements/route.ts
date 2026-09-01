import { adPlacements } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { adPlacementCreateSchema } from '@/lib/validation';
import { created, defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) => {
    const list = await db.select().from(adPlacements).orderBy(adPlacements.id);
    return ok({ placements: list });
  },
});

export const POST = defineApi({
  body: adPlacementCreateSchema,
  handler: async ({ db, ip }, d) => {
    const inserted = await db
      .insert(adPlacements)
      .values({
        campaign_id: d.campaign_id,
        site_id: d.site_id,
        slot_key: d.slot_key,
        page_rule: d.page_rule ?? null,
        device_rule: d.device_rule ?? null,
      })
      .returning();

    const row = inserted[0];
    if (!row) return { kind: 'error', error: 'insert_failed', status: 500 };

    await writeAudit({
      action: 'ad_placement.create',
      entity_type: 'ad_placement',
      entity_id: row.id,
      after: { campaign_id: d.campaign_id, site_id: d.site_id, slot_key: d.slot_key },
      ip,
    });

    return created(row);
  },
});
