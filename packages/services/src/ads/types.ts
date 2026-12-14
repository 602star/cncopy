import type { AdSlotFormat } from '@cncopy/shared';

/**
 * 广告类型与投放上下文(依据 V1_IMPLEMENTATION_PLAN.md §24.4 / spec §12)。
 *
 * V1 只支持 INTERNAL / IMAGE 广告(creative.image_url),不开放任意脚本广告。
 */

/** V1 创意格式:仅图片 Banner,用于 ad_slots.allowed_formats 白名单匹配。 */
export const AD_FORMAT_IMAGE = 'image' as const;

export interface ResolvedAd {
  frequencyCap?: { max_impressions: number; window_minutes: number };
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
  alternatives?: ResolvedAd[];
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
