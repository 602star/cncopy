import { createDb } from '@cncopy/db';
import { findAdClickTarget, recordAdEvent, resolveAdForSlot, resolveAdForViewable, resolveSlot, type ResolvedAd, type ResolvedSlot } from '@cncopy/services';
import { createLogger } from '@cncopy/shared';
import { getPool } from './db';

const logger = createLogger('web');

/**
 * Web 广告薄封装:注入连接池,广告事件 best-effort(失败不影响渲染/跳转)。
 */

export function getAdForSlot(
  siteId: number,
  slotKey: string,
  ctx?: { path?: string; userAgent?: string },
): Promise<ResolvedAd | null> {
  return resolveAdForSlot(createDb(getPool()), siteId, slotKey, ctx);
}

/** 整体解析广告位(含形态 format + 一个或多个广告)。 */
export function getSlot(
  siteId: number,
  slotKey: string,
  ctx?: { path?: string; userAgent?: string },
): Promise<ResolvedSlot | null> {
  return resolveSlot(createDb(getPool()), siteId, slotKey, ctx);
}

export function getAdClickTarget(
  siteId: number,
  placementId: number,
): Promise<{ campaignId: number; slotKey: string; targetUrl: string } | null> {
  return findAdClickTarget(createDb(getPool()), siteId, placementId);
}

export async function recordAdRendered(siteId: number, ad: ResolvedAd): Promise<void> {
  try {
    await recordAdEvent(createDb(getPool()), {
      siteId,
      campaignId: ad.campaignId,
      placementId: ad.placementId,
      slotKey: ad.slotKey,
      eventType: 'rendered',
    });
  } catch (err) {
    logger.warn('ad_event_failed', {
      site_id: siteId,
      campaign_id: ad.campaignId,
      slot_key: ad.slotKey,
      event_type: 'rendered',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function getAdViewableTarget(
  siteId: number,
  placementId: number,
): Promise<{ campaignId: number; slotKey: string } | null> {
  return resolveAdForViewable(createDb(getPool()), siteId, placementId);
}

export async function recordAdViewable(
  siteId: number,
  input: { campaignId: number; placementId: number; slotKey: string },
): Promise<void> {
  try {
    await recordAdEvent(createDb(getPool()), {
      siteId,
      campaignId: input.campaignId,
      placementId: input.placementId,
      slotKey: input.slotKey,
      eventType: 'viewable',
    });
  } catch (err) {
    logger.warn('ad_event_failed', {
      site_id: siteId,
      campaign_id: input.campaignId,
      slot_key: input.slotKey,
      event_type: 'viewable',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
