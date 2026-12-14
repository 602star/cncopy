import { adCampaigns } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { adCampaignCreateSchema } from '@/lib/validation';
import { created, defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) => {
    const list = await db.select().from(adCampaigns).orderBy(adCampaigns.id);
    return ok({ campaigns: list });
  },
});

export const POST = defineApi({
  body: adCampaignCreateSchema,
  handler: async ({ db, ip }, d) => {
    const inserted = await db
      .insert(adCampaigns)
      .values({
        name: d.name,
        type: 'internal',
        target_url: d.target_url ?? null,
        creative: d.creative,
        start_at: d.start_at ? new Date(d.start_at) : null,
        end_at: d.end_at ? new Date(d.end_at) : null,
        priority: d.priority,
        weight: d.weight,
        frequency_cap: d.frequency_cap ?? null,
      })
      .returning();

    const row = inserted[0];
    if (!row) return { kind: 'error', error: 'insert_failed', status: 500 };

    await writeAudit({
      action: 'ad_campaign.create',
      entity_type: 'ad_campaign',
      entity_id: row.id,
      after: { name: d.name, target_url: d.target_url ?? null },
      ip,
    });

    return created(row);
  },
});
