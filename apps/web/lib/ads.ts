import {downloadRules} from '@/lib/site-rules'
import { createDb } from '@cncopy/db';
import { findAdClickTarget, resolveAdForSlot, resolveAdForViewable, resolveSlot, type ResolvedAd, type ResolvedSlot } from '@cncopy/services';
import { getPool } from './db';
import { recordAdEventBuffered } from './ad-events';

/**
 * Web 广告薄封装:注入连接池;广告事件 best-effort 缓冲写(失败不影响渲染/跳转)。
 */

export function getAdForSlot(
  siteId: number,
  slotKey: string,
  ctx?: { path?: string; userAgent?: string },
): Promise<ResolvedAd | null> {
  if(!downloadRules(siteId).ads)return Promise.resolve(null)
  return resolveAdForSlot(createDb(getPool()), siteId, slotKey, ctx);
}

/** 整体解析广告位(含形态 format + 一个或多个广告)。 */
export function getSlot(
  siteId: number,
  slotKey: string,
  ctx?: { path?: string; userAgent?: string },
): Promise<ResolvedSlot | null> {
  if(!downloadRules(siteId).ads)return Promise.resolve(null)
  return resolveSlot(createDb(getPool()), siteId, slotKey, ctx);
}

export function getAdClickTarget(
  siteId: number,
  placementId: number,
): Promise<{ campaignId: number; slotKey: string; targetUrl: string } | null> {
  if(!downloadRules(siteId).ads)return Promise.resolve(null)
  return findAdClickTarget(createDb(getPool()), siteId, placementId);
}

export function recordAdRendered(siteId: number, ad: Pick<ResolvedAd, 'placementId' | 'campaignId' | 'slotKey'>): void {
  recordAdEventBuffered({
    siteId,
    campaignId: ad.campaignId,
    placementId: ad.placementId,
    slotKey: ad.slotKey,
    eventType: 'rendered',
  });
}

export function getAdViewableTarget(
  siteId: number,
  placementId: number,
): Promise<{ campaignId: number; slotKey: string } | null> {
  if(!downloadRules(siteId).ads)return Promise.resolve(null)
  return resolveAdForViewable(createDb(getPool()), siteId, placementId);
}

export function recordAdViewable(
  siteId: number,
  input: { campaignId: number; placementId: number; slotKey: string },
): void {
  recordAdEventBuffered({
    siteId,
    campaignId: input.campaignId,
    placementId: input.placementId,
    slotKey: input.slotKey,
    eventType: 'viewable',
  });
}

export function recordAdClick(
  siteId: number,
  input: { campaignId: number; placementId: number; slotKey: string },
): void {
  recordAdEventBuffered({
    siteId,
    campaignId: input.campaignId,
    placementId: input.placementId,
    slotKey: input.slotKey,
    eventType: 'click',
  });
}
