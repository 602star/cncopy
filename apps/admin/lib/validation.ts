import { z } from 'zod';
import { MAX_BATCH, MAX_GROUP_LENGTH, MAX_TAG_LENGTH, MAX_TAGS, uniqueTags } from './project-classification';
import type {
  AdSlotFormat,
  AdSlotKey,
  HostType,
  ProjectStatus,
  ProjectVisibility,
  RedeemScopeType,
  SiteStatus,
  SourceAuthMode,
} from '@cncopy/shared';
import {
  AD_SLOT_FORMAT_VALUES,
  AD_SLOT_KEY_VALUES,
  HOST_TYPE_VALUES,
  PROJECT_STATUS_VALUES,
  PROJECT_VISIBILITY_VALUES,
  REDEEM_SCOPE_TYPE_VALUES,
  SITE_STATUS_VALUES,
  SOURCE_AUTH_MODE_VALUES,
} from '@cncopy/shared';

/** 兼容 zod v3/v4 的错误详情结构。 */
export function zodIssues(error: z.ZodError): unknown {
  const e = error as z.ZodError & { issues?: unknown[]; errors?: unknown[] };
  return e.issues ?? e.errors ?? error.message;
}

const groupText = z.string().trim().max(MAX_GROUP_LENGTH).regex(/^[^\r\n]*$/);
const groupName = groupText.nullable().transform((s) => s || null);
const tagName = z.string().trim().min(1).max(MAX_TAG_LENGTH).regex(/^[^,，、\r\n]+$/);
const projectTags = z.array(tagName).max(MAX_TAGS).transform(uniqueTags);

// 统一管理按整个分类生效，项目 ID 仅用于核对用户确认的范围。
const projectIds = z.array(z.number().int().positive());
const groupLabel = groupText.min(1);
export const classificationSchema = z.intersection(
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('group'), name: groupLabel, target: groupLabel.optional() }),
    z.object({ kind: z.literal('tag'), name: tagName, target: tagName.optional() }),
  ]),
  z.discriminatedUnion('action', [
    z.object({ action: z.literal('create'), target: z.never().optional() }),
    z.object({ action: z.literal('delete'), project_ids: projectIds, target: z.never().optional() }),
    z.object({ action: z.enum(['rename', 'merge']), project_ids: projectIds, target: z.string().trim().min(1) }),
  ]),
);

export const projectBatchSchema = z.intersection(
  z.object({ ids: projectIds.min(1).max(MAX_BATCH).transform((ids) => [...new Set(ids)]) }),
  z.discriminatedUnion('action', [
    z.object({ action: z.literal('group'), group_name: groupName }),
    z.object({ action: z.enum(['add', 'remove']), tags: projectTags.refine((tags) => tags.length > 0) }),
  ]),
);

export const projectCreateSchema = z.object({
  group_name: groupName.optional(),
  tags: projectTags.optional(),
  name: z.string().min(1).max(200),
  key: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'key 只能包含小写字母、数字、连字符'),
  official_url: z.string().url().nullish(),
  docs_url: z.string().url().nullish(),
  github_owner: z.string().max(200).nullish(),
  github_repo: z.string().max(200).nullish(),
  github_visibility: z
    .enum(PROJECT_VISIBILITY_VALUES as [ProjectVisibility, ...ProjectVisibility[]])
    .default('PUBLIC'),
  source_auth_mode: z
    .enum(SOURCE_AUTH_MODE_VALUES as [SourceAuthMode, ...SourceAuthMode[]])
    .default('NONE'),
  license_name: z.string().nullish(),
  authorization_expires_at: z.string().datetime({ offset: true }).nullish(),
  authorization_note: z.string().nullish(),
});

export const projectUpdateSchema = projectCreateSchema.partial().extend({
  github_visibility: projectCreateSchema.shape.github_visibility.removeDefault().optional(),
  source_auth_mode: projectCreateSchema.shape.source_auth_mode.removeDefault().optional(),
  status: z.enum(PROJECT_STATUS_VALUES as [ProjectStatus, ...ProjectStatus[]]).optional(),
});

export const siteCreateSchema = z.object({
  project_id: z.number().int().positive(),
  domain: z.string().min(1).max(253),
  www_domain: z.string().max(253).nullish(),
  download_domain: z.string().max(253).nullish(),
  name_zh: z.string().nullish(),
  brand_name: z.string().nullish(),
  slug: z.string().max(100).nullish(),
  locale: z.string().max(32).default('zh-CN'),
  announcement: z.object({
    text: z.string().trim().min(1).max(240),
    url: z.string().url().max(2048).regex(/^https?:\/\//i).nullish(),
    start: z.string().datetime({ offset: true }).nullish(),
    end: z.string().datetime({ offset: true }).nullish(),
  }).refine(a => !a.start || !a.end || Date.parse(a.start) < Date.parse(a.end), '公告结束时间须晚于开始时间').nullish(),
  logo_url: z.string().nullish(),
  theme_json: z.record(z.string(), z.unknown()).default({}),
  seo_json: z.record(z.string(), z.unknown()).default({}),
  analytics_json: z.record(z.string(), z.unknown()).default({}),
});

// Zod 4 的 partial 仍会填充内部默认值。PATCH 只应写入调用者提交的字段。
export const siteUpdateSchema = siteCreateSchema.partial().extend({
  locale: siteCreateSchema.shape.locale.removeDefault().optional(),
  theme_json: siteCreateSchema.shape.theme_json.removeDefault().optional(),
  seo_json: siteCreateSchema.shape.seo_json.removeDefault().optional(),
  analytics_json: siteCreateSchema.shape.analytics_json.removeDefault().optional(),
  status: z.enum(SITE_STATUS_VALUES as [SiteStatus, ...SiteStatus[]]).optional(),
});

export const hostCreateSchema = z.object({
  site_id: z.number().int().positive(),
  hostname: z.string().min(1).max(253),
  host_type: z.enum(HOST_TYPE_VALUES as [HostType, ...HostType[]]),
  is_canonical: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export const hostUpdateSchema = hostCreateSchema.partial();

export const redeemBatchCreateSchema = z.object({
  auto_issue: z.boolean().optional(),
  name: z.string().min(1).max(200),
  quantity: z.number().int().min(1).max(5000),
  site_id: z.number().int().positive(),
  max_uses: z.number().int().min(1).max(1_000_000).nullish(),
  valid_from: z.string().datetime({ offset: true }).nullish(),
  expires_at: z.string().datetime({ offset: true }).nullish(),
  scope_type: z
    .enum(REDEEM_SCOPE_TYPE_VALUES as [RedeemScopeType, ...RedeemScopeType[]])
    .default('site'),
  scope_id: z.number().int().positive().nullish(),
  code_prefix: z
    .string()
    .max(16)
    .regex(/^[a-zA-Z0-9]+$/, '前缀只能包含字母和数字')
    .nullish(),
  sales_channel: z.string().max(200).nullish(),
  note: z.string().max(2000).nullish(),
});

export const adCampaignCreateSchema = z.object({
  name: z.string().min(1).max(200),
  target_url: z.string().url().nullish(),
  /** 创意必须携带 image_url:解析层对无图活动直接跳过,缺失会导致前台永不展示。 */
  creative: z
    .record(z.string(), z.unknown())
    .refine((c) => typeof c.image_url === 'string' && c.image_url.trim().length > 0, {
      message: '创意缺少 image_url,前台将无法展示该广告',
    })
    .default({ image_url: '', alt: '' } as Record<string, unknown>),
  start_at: z.string().datetime({ offset: true }).nullish(),
  end_at: z.string().datetime({ offset: true }).nullish(),
  frequency_cap: z.object({
    max_impressions: z.number().int().min(1).max(1000),
    window_minutes: z.number().int().min(1).max(525600),
  }).nullish(),
  priority: z.number().int().min(-1000).max(1000).default(0),
  weight: z.number().int().min(1).max(1_000_000).default(1),
});

export const adCampaignUpdateSchema = adCampaignCreateSchema.partial().extend({
  creative: adCampaignCreateSchema.shape.creative.removeDefault().optional(),
  priority: adCampaignCreateSchema.shape.priority.removeDefault().optional(),
  weight: adCampaignCreateSchema.shape.weight.removeDefault().optional(),
  enabled: z.boolean().optional(),
});

export const adPlacementCreateSchema = z.object({
  campaign_id: z.number().int().positive(),
  site_id: z.number().int().positive(),
  slot_key: z
    .enum(AD_SLOT_KEY_VALUES as [AdSlotKey, ...AdSlotKey[]]),
  page_rule: z.string().max(500).nullish(),
  device_rule: z.string().max(500).nullish(),
});

export const adPlacementUpdateSchema = adPlacementCreateSchema.partial();

export const adSlotUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  format: z.enum(AD_SLOT_FORMAT_VALUES as [AdSlotFormat, ...AdSlotFormat[]]).optional(),
  reserved_height: z.number().int().positive().max(2000).nullish(),
  allowed_formats: z.array(z.string().min(1).max(50)).max(20).nullish(),
  enabled: z.boolean().optional(),
});

export const nodeCreateSchema = z.object({
  node_id: z.string().min(1).max(128).regex(/^[a-zA-Z0-9-]+$/, 'node_id 只能包含字母、数字、连字符'),
  name: z.string().min(1).max(200),
  endpoint: z.string().min(1).max(253),
  region: z.string().max(64).default('default'),
  max_bandwidth_mbps: z.number().positive().max(1_000_000).default(1000),
  weight: z.number().int().min(1).max(10).default(5),
  enabled: z.boolean().default(true),
});

export const nodeUpdateSchema = nodeCreateSchema.partial();
