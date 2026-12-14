import { adCampaigns, adEvents as events, and, eq, gte, lte, sites, sql } from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const GET = defineApi({
  handler: ({ db }) => {
    const now = Date.now();
    const rows = db
      .select({
        campaign: adCampaigns.name,
        campaign_id: events.campaign_id,
        site: sites.domain,
        slot: events.slot_key,
        placement_id: events.placement_id,
        rendered: sql<number>`sum(${events.event_type} = 'rendered')`,
        viewable: sql<number>`sum(${events.event_type} = 'viewable')`,
        clicks: sql<number>`sum(${events.event_type} = 'click')`,
      })
      .from(events)
      .innerJoin(adCampaigns, eq(events.campaign_id, adCampaigns.id))
      .innerJoin(sites, eq(sites.id, events.site_id))
      .where(and(gte(events.created_at, new Date(now - 30 * 86400000)), lte(events.created_at, new Date(now))))
      .groupBy(events.campaign_id, events.site_id, events.slot_key, events.placement_id)
      .all();
    const expiring = db
      .select({ id: adCampaigns.id, name: adCampaigns.name, end: adCampaigns.end_at })
      .from(adCampaigns)
      .where(
        and(
          eq(adCampaigns.enabled, true),
          gte(adCampaigns.end_at, new Date(now)),
          lte(adCampaigns.end_at, new Date(now + 7 * 86400000)),
        ),
      )
      .orderBy(adCampaigns.end_at)
      .all();
    return ok({ rows, expiring });
  },
});
