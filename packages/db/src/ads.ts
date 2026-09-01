import { and, asc, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import type { AdSlotFormat } from '@cncopy/shared';
import type { Db } from './client';
import { adCampaigns, adEvents, adPlacements, adSlots } from './schema';

/**
 * 广告读取与事件(依据 V1_IMPLEMENTATION_PLAN.md §24.4 / spec §12)。
 *
 * V1 只支持 INTERNAL / IMAGE 广告(creative.image_url),不开放任意脚本广告。
 * 所有查询显式按 site 作用域,防止跨租户投放。
 *
 * 广告位形态(format)决定渲染方式(参考 IAB 标准 + 赞助商墙形态):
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

/** V1 创意格式:仅图片 Banner,用于 ad_slots.allowed_formats 白名单匹配。 */
export const AD_FORMAT_IMAGE = 'image' as const;

export interface ResolvedAd {
  placementId: number;
  campaignId: number;
  slotKey: string;
  reservedHeight: number | null;
  imageUrl: string;
  targetUrl: string;
  alt: string;
}

/** 整体广告位解析结果:形态 + 一个或多个广告。 */
export interface ResolvedSlot {
  slotKey: string;
  format: AdSlotFormat;
  reservedHeight: number | null;
  ads: ResolvedAd[];
}

export interface ResolveAdContext {
  /** 解析基准时间,默认当前时间(便于测试注入)。 */
  now?: Date;
  /** 当前请求路径(不含 query),用于 page_rule 匹配;缺省时无法匹配具体路径规则。 */
  path?: string;
  /** 请求 User-Agent,用于 device_rule 匹配;缺省按 desktop 处理。 */
  userAgent?: string;
  /** 随机源,默认 Math.random(便于测试注入,保证轮播可复现)。 */
  random?: () => number;
}

/**
 * 设备类型判定:移动端关键词命中即 mobile,否则 desktop。
 * 不追求覆盖全部 UA,仅满足 device_rule 的粗粒度分流需求。
 */
export function classifyDevice(userAgent: string): 'mobile' | 'desktop' {
  return /mobi|android|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(userAgent)
    ? 'mobile'
    : 'desktop';
}

/**
 * device_rule 匹配:逗号分隔,取值 all/mobile/desktop(大小写不敏感)。
 * 空/未配置 = 不限。例如 `mobile`、`mobile,desktop`、`all`。
 */
export function matchesDeviceRule(rule: string | null | undefined, userAgent: string): boolean {
  const r = (rule ?? '').trim().toLowerCase();
  if (!r) return true;
  const device = classifyDevice(userAgent);
  const allowed = r
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes('all') || allowed.includes(device);
}

/** 将路径 glob(`*` 为通配符)编译为全匹配正则。 */
function globToRegExp(pattern: string): RegExp {
  let re = '';
  for (const ch of pattern) {
    if (ch === '*') re += '.*';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/**
 * page_rule 匹配:逗号分隔的路径 glob。`*` 匹配任意串。
 * - 空/未配置 = 不限;
 * - `/download` 精确匹配;/releases/* 前缀通配。
 * 有规则但无路径上下文时保守返回 false(避免把限定广告投到错误页面)。
 */
export function matchesPageRule(rule: string | null | undefined, path?: string): boolean {
  const r = (rule ?? '').trim();
  if (!r) return true;
  const p = (path ?? '').trim();
  if (!p) return false;
  return r
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((pattern) => globToRegExp(pattern).test(p));
}

/**
 * 按 weight 加权随机抽取一项(权重取整、下限 1)。
 * 顺序稳定:同权重时落在靠前者概率更高,但整体分布服从权重比例。
 */
export function pickWeighted<T>(
  items: T[],
  weightOf: (item: T) => number,
  random: () => number = Math.random,
): T {
  if (items.length === 0) throw new Error('pickWeighted: empty items');
  const weights = items.map((it) => Math.max(1, Math.floor(weightOf(it)) || 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r < 0) return items[i]!;
  }
  return items[items.length - 1]!;
}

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
  return { slotKey, format, reservedHeight, ads: [ad] };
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
