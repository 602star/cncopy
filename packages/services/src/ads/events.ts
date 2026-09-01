import { adCampaigns, adEvents, adPlacements, and, eq, type Db } from '@cncopy/db';

/**
 * 广告事件与点击/可见性目标解析(依据 spec §12 / §24.5)。
 */

export interface AdEventInput {
  siteId: number;
  campaignId: number;
  placementId: number | null;
  slotKey: string;
  eventType: 'rendered' | 'viewable' | 'click';
  ipHash?: string | null;
}

/** 记录广告事件(rendered / viewable / click 语义分开,§24.5)。 */
export async function recordAdEvent(db: Db, input: AdEventInput): Promise<void> {
  await db.insert(adEvents).values({
    site_id: input.siteId,
    campaign_id: input.campaignId,
    placement_id: input.placementId,
    slot_key: input.slotKey,
    event_type: input.eventType,
    ip_hash: input.ipHash ?? null,
  });
}

export interface AdClickTarget {
  campaignId: number;
  slotKey: string;
  targetUrl: string;
}

/**
 * 解析广告点击跳转目标(按 site + placement 作用域,§24.5 click 语义)。
 * 仅返回 internal 类型且 target_url 非空的目标;目标 URL 安全性由调用方校验。
 */
export async function findAdClickTarget(
  db: Db,
  siteId: number,
  placementId: number,
): Promise<AdClickTarget | null> {
  const rows = await db
    .select({
      campaign_id: adCampaigns.id,
      slot_key: adPlacements.slot_key,
      target_url: adCampaigns.target_url,
      type: adCampaigns.type,
    })
    .from(adPlacements)
    .innerJoin(adCampaigns, eq(adPlacements.campaign_id, adCampaigns.id))
    .where(
      and(
        eq(adPlacements.id, placementId),
        eq(adPlacements.site_id, siteId),
        eq(adCampaigns.type, 'internal'),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row || !row.target_url) return null;
  return { campaignId: row.campaign_id, slotKey: row.slot_key, targetUrl: row.target_url };
}

export interface AdViewableTarget {
  campaignId: number;
  slotKey: string;
}

/**
 * 解析 viewable 事件所需的 campaign/slot(按 site + placement 作用域)。
 * 与 findAdClickTarget 不同:不要求 target_url 非空(IMAGE 广告可无跳转)。
 */
export async function resolveAdForViewable(
  db: Db,
  siteId: number,
  placementId: number,
): Promise<AdViewableTarget | null> {
  const rows = await db
    .select({
      campaign_id: adCampaigns.id,
      slot_key: adPlacements.slot_key,
    })
    .from(adPlacements)
    .innerJoin(adCampaigns, eq(adPlacements.campaign_id, adCampaigns.id))
    .where(
      and(
        eq(adPlacements.id, placementId),
        eq(adPlacements.site_id, siteId),
        eq(adCampaigns.type, 'internal'),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return { campaignId: row.campaign_id, slotKey: row.slot_key };
}
