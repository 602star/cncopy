import { and, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import type { Db } from './client';
import { adCampaigns, adEvents, adPlacements, adSlots } from './schema';

/**
 * 广告读取与事件(依据 V1_IMPLEMENTATION_PLAN.md §24.4)。
 *
 * V1 只支持 INTERNAL / IMAGE 广告(creative.image_url),不开放任意脚本广告。
 * 所有查询显式按 site 作用域,防止跨租户投放。
 */

export interface ResolvedAd {
  placementId: number;
  campaignId: number;
  slotKey: string;
  reservedHeight: number | null;
  imageUrl: string;
  targetUrl: string;
  alt: string;
}

/** 为某站点 + 广告位解析一个可投放广告(按 priority 降序取第一个有效 IMAGE 广告)。 */
export async function resolveAdForSlot(
  db: Db,
  siteId: number,
  slotKey: string,
  now: Date = new Date(),
): Promise<ResolvedAd | null> {
  const rows = await db
    .select({
      placement_id: adPlacements.id,
      campaign_id: adCampaigns.id,
      slot_key: adPlacements.slot_key,
      name: adCampaigns.name,
      type: adCampaigns.type,
      target_url: adCampaigns.target_url,
      creative: adCampaigns.creative,
      reserved_height: adSlots.reserved_height,
    })
    .from(adPlacements)
    .innerJoin(adCampaigns, eq(adPlacements.campaign_id, adCampaigns.id))
    .leftJoin(adSlots, eq(adSlots.slot_key, adPlacements.slot_key))
    .where(
      and(
        eq(adPlacements.site_id, siteId),
        eq(adPlacements.slot_key, slotKey),
        eq(adCampaigns.enabled, true),
        eq(adCampaigns.type, 'internal'),
        or(isNull(adCampaigns.start_at), lte(adCampaigns.start_at, now)),
        or(isNull(adCampaigns.end_at), gte(adCampaigns.end_at, now)),
      ),
    )
    .orderBy(desc(adCampaigns.priority), desc(adCampaigns.id));

  for (const row of rows) {
    const creative = (row.creative ?? {}) as Record<string, unknown>;
    const imageUrl = typeof creative.image_url === 'string' ? creative.image_url : '';
    if (!imageUrl) continue;
    const alt = typeof creative.alt === 'string' ? creative.alt : row.name;
    return {
      placementId: row.placement_id,
      campaignId: row.campaign_id,
      slotKey: row.slot_key,
      reservedHeight: row.reserved_height,
      imageUrl,
      targetUrl: row.target_url ?? '',
      alt,
    };
  }
  return null;
}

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
