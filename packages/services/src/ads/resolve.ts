import {
  adCampaigns,
  adPlacements,
  adSlots,
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lte,
  or,
  type Db,
} from '@cncopy/db';
import type { AdSlotFormat } from '@cncopy/shared';
import { AD_FORMAT_IMAGE, type ResolveAdContext, type ResolvedAd, type ResolvedSlot } from './types';
import { matchesDeviceRule, matchesPageRule, pickWeighted } from './rules';

/**
 * 广告投放解析(依据 V1_IMPLEMENTATION_PLAN.md §24.4 / spec §12)。
 *
 * 广告位形态(format)决定渲染方式:
 *   - banner: 横向横幅,单广告,priority 取最高档 + 档内 weight 加权轮播;
 *   - skyscraper: 侧栏竖版,多个竖排;
 *   - sponsors: 赞助商墙(logo 网格),多个;
 *   - popup: 弹窗,单广告,客户端延时 + 频控。
 *
 * 投放解析过滤顺序:
 *   1. campaign enabled + 时间窗(type=internal)
 *   2. slot enabled(slot 级上下线)
 *   3. allowed_formats 白名单(V1 仅 image)
 *   4. page_rule(路径匹配) / device_rule(设备匹配)
 */

interface Candidate {
  ad: ResolvedAd;
  priority: number;
  weight: number;
  placementId: number;
}

interface CollectedSlot {
  format: AdSlotFormat;
  reservedHeight: number | null;
  candidates: Candidate[];
}

/**
 * 收集某站点 + 广告位下所有「可投放」候选,并携带 slot 形态元数据。
 * 过滤:campaign 启用/时间窗 → slot 启用 → 格式白名单 → 页面/设备规则 → 创意图片。
 */
async function collectCandidates(
  db: Db,
  siteId: number,
  slotKey: string,
  ctx: ResolveAdContext,
): Promise<CollectedSlot> {
  const now = ctx.now ?? new Date();

  const rows = await db
    .select({
      placement_id: adPlacements.id,
      campaign_id: adCampaigns.id,
      slot_key: adPlacements.slot_key,
      name: adCampaigns.name,
      target_url: adCampaigns.target_url,
      creative: adCampaigns.creative,
      priority: adCampaigns.priority,
      weight: adCampaigns.weight,
      cap: adCampaigns.frequency_cap,
      page_rule: adPlacements.page_rule,
      device_rule: adPlacements.device_rule,
      reserved_height: adSlots.reserved_height,
      slot_format: adSlots.format,
      slot_enabled: adSlots.enabled,
      slot_allowed_formats: adSlots.allowed_formats,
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
    .orderBy(desc(adCampaigns.priority), asc(adPlacements.id));

  const first = rows[0];
  // slot 缺失或禁用时视为不可投放(缺 slot 行兼容历史数据,视为 banner)
  const collected: CollectedSlot = {
    format: (first?.slot_format ?? 'banner') as AdSlotFormat,
    reservedHeight: first?.reserved_height ?? null,
    candidates: [],
  };

  for (const row of rows) {
    // slot 级开关(缺行视为启用,兼容未 seed 的历史数据)
    if (row.slot_enabled === false) continue;
    // 格式白名单(未配置 = 不限;V1 仅 image)
    const formats = row.slot_allowed_formats ?? [];
    if (formats.length > 0 && !formats.includes(AD_FORMAT_IMAGE)) continue;
    // 页面 / 设备规则
    if (!matchesPageRule(row.page_rule, ctx.path)) continue;
    if (!matchesDeviceRule(row.device_rule, ctx.userAgent ?? '')) continue;
    // 创意图片缺失则跳过(空 creative 不投放)
    const creative = (row.creative ?? {}) as Record<string, unknown>;
    const imageUrl = typeof creative.image_url === 'string' ? creative.image_url : '';
    if (!imageUrl) continue;
    const alt = typeof creative.alt === 'string' ? creative.alt : (row.name ?? '');
    collected.candidates.push({
      ad: {
        ...(row.cap ? { frequencyCap: row.cap } : {}),
        placementId: row.placement_id,
        campaignId: row.campaign_id,
        slotKey: row.slot_key,
        reservedHeight: row.reserved_height,
        imageUrl,
        targetUrl: row.target_url ?? '',
        alt,
      },
      priority: row.priority,
      weight: row.weight,
      placementId: row.placement_id,
    });
  }

  return collected;
}

/**
 * 为某站点 + 广告位解析单个可投放广告:
 * 先过滤,再按 priority 取最高档,档内按 weight 加权轮播。
 * 适用于 banner / popup 等「同位置一个广告」的形态。
 */
export async function resolveAdForSlot(
  db: Db,
  siteId: number,
  slotKey: string,
  ctx: ResolveAdContext = {},
): Promise<ResolvedAd | null> {
  const random = ctx.random ?? Math.random;
  const { candidates } = await collectCandidates(db, siteId, slotKey, ctx);
  if (candidates.length === 0) return null;

  // 最高优先级档 + 档内加权轮播
  let maxPriority = -Infinity;
  for (const c of candidates) if (c.priority > maxPriority) maxPriority = c.priority;
  const tier = candidates.filter((c) => c.priority === maxPriority);
  return pickWeighted(tier, (c) => c.weight, random).ad;
}

/**
 * 为某站点 + 广告位解析多个可投放广告(按 priority 降序、weight 降序、id 升序排序取前 N)。
 * 适用于 sponsors 赞助商墙 / skyscraper 侧栏竖排等「一个位置多个广告」的形态。
 */
export async function resolveAdsForSlot(
  db: Db,
  siteId: number,
  slotKey: string,
  ctx: ResolveAdContext = {},
  limit = 12,
): Promise<ResolvedAd[]> {
  const { candidates } = await collectCandidates(db, siteId, slotKey, ctx);
  candidates.sort(
    (a, b) =>
      b.priority - a.priority || b.weight - a.weight || a.placementId - b.placementId,
  );
  return candidates.slice(0, Math.max(0, limit)).map((c) => c.ad);
}

/**
 * 整体解析某广告位:返回形态(format) + 一个或多个广告。
 * 前端据此分派到对应渲染组件(横幅/侧栏竖版/赞助商墙/弹窗)。
 *
 * 数量规则:
 *   - banner / popup → 单个(轮播);
 *   - skyscraper → 至多 3 个竖排;
 *   - sponsors → 至多 12 个 logo。
 */
export async function resolveSlot(
  db: Db,
  siteId: number,
  slotKey: string,
  ctx: ResolveAdContext = {},
): Promise<ResolvedSlot | null> {
  const { format, reservedHeight, candidates } = await collectCandidates(db, siteId, slotKey, ctx);

  if (format === 'sponsors' || format === 'skyscraper') {
    const limit = format === 'sponsors' ? 12 : 3;
    candidates.sort(
      (a, b) =>
        b.priority - a.priority || b.weight - a.weight || a.placementId - b.placementId,
    );
    return {
      slotKey,
      format,
      reservedHeight,
      ads: candidates.slice(0, limit).map((c) => c.ad),
      alternatives: candidates.slice(limit, limit + 12).map(c => c.ad),
    };
  }

  // banner / popup / 未知格式:单个轮播
  const random = ctx.random ?? Math.random;
  if (candidates.length === 0) {
    return { slotKey, format, reservedHeight, ads: [] };
  }
  let maxPriority = -Infinity;
  for (const c of candidates) if (c.priority > maxPriority) maxPriority = c.priority;
  const tier = candidates.filter((c) => c.priority === maxPriority);
  const ad = pickWeighted(tier, (c) => c.weight, random).ad;
  if (!ad.frequencyCap) return { slotKey, format, reservedHeight, ads: [ad] };
  // 首选活动达到频控后，客户端依次尝试同优先级和较低优先级的候选。
  const remaining = candidates.filter(c => c.ad !== ad);
  const alternatives: ResolvedAd[] = [];
  while (remaining.length && alternatives.length < 12) {
    const tier = remaining.filter(c => c.priority === remaining[0]!.priority);
    const next = pickWeighted(tier, c => c.weight, random);
    alternatives.push(next.ad);
    if (!next.ad.frequencyCap) break;
    remaining.splice(remaining.indexOf(next), 1);
  }
  return { slotKey, format, reservedHeight, ads: [ad], alternatives };
}
