import { z } from 'zod';
import {
  HOST_TYPE_VALUES,
  PROJECT_VISIBILITY_VALUES,
  SITE_STATUS_VALUES,
  SOURCE_AUTH_MODE_VALUES,
  type HostType,
  type ProjectVisibility,
  type SiteStatus,
  type SourceAuthMode,
} from '@cncopy/shared';
import { siteContentSchema, type SiteContent } from './content';

/**
 * 站点定义包(Site Bundle)规范 schema(§4.1)。
 *
 * 顶层为固定键序的严格对象(.strict()),拒绝未知字段,保证:
 *  - 导出结果字节稳定(meta 与 DB 自增 id/时间戳除外);
 *  - 外部 AI 生成的 bundle 能被确定性校验并拦截格式/枚举/缺字段错误。
 */

export const SITE_BUNDLE_SCHEMA_VERSION = 1;
export const BUNDLE_KIND = 'cncopy.site-bundle';
export const BUNDLE_GENERATORS = ['cli', 'admin', 'ai'] as const;
export type BundleGenerator = (typeof BUNDLE_GENERATORS)[number];

const bundleProjectSchema = z
  .object({
    key: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/, 'project.key 只能包含小写字母、数字、连字符'),
    name: z.string().min(1).max(200),
    github_owner: z.string().max(200).nullable(),
    github_repo: z.string().max(200).nullable(),
    official_url: z.string().url().nullable(),
    license_name: z.string().nullable(),
    authorization_expires_at: z.string().datetime({ offset: true }).nullable(),
    authorization_note: z.string().nullable(),
    github_visibility: z.enum(PROJECT_VISIBILITY_VALUES as [ProjectVisibility, ...ProjectVisibility[]]),
    source_auth_mode: z.enum(SOURCE_AUTH_MODE_VALUES as [SourceAuthMode, ...SourceAuthMode[]]),
  })
  .strict();

const bundleSiteSchema = z
  .object({
    domain: z.string().min(1).max(253),
    www_domain: z.string().max(253).nullable(),
    download_domain: z.string().max(253).nullable(),
    slug: z.string().max(100).nullable(),
    name_zh: z.string().nullable(),
    brand_name: z.string().nullable(),
    locale: z.string().max(32),
    logo_url: z.string().nullable(),
    theme: z.record(z.string(), z.unknown()),
    seo: z.record(z.string(), z.unknown()),
    analytics: z.record(z.string(), z.unknown()),
    status: z.enum(SITE_STATUS_VALUES as [SiteStatus, ...SiteStatus[]]),
  })
  .strict();

const bundleHostSchema = z
  .object({
    hostname: z.string().min(1).max(253),
    host_type: z.enum(HOST_TYPE_VALUES as [HostType, ...HostType[]]),
    is_canonical: z.boolean(),
    enabled: z.boolean(),
  })
  .strict();

const bundleMetaSchema = z
  .object({
    exported_at: z.string().datetime({ offset: true }).nullable(),
    source_domain: z.string().nullable(),
    source_site_id: z.number().int().nullable(),
    generator: z.enum(BUNDLE_GENERATORS),
  })
  .strict();

export const siteBundleSchema = z
  .object({
    schema_version: z.literal(SITE_BUNDLE_SCHEMA_VERSION),
    kind: z.literal(BUNDLE_KIND),
    meta: bundleMetaSchema,
    project: bundleProjectSchema,
    site: bundleSiteSchema,
    hosts: z.array(bundleHostSchema),
    content: siteContentSchema,
  })
  .strict();

export type SiteBundleProject = z.infer<typeof bundleProjectSchema>;
export type SiteBundleSite = z.infer<typeof bundleSiteSchema>;
export type SiteBundleHost = z.infer<typeof bundleHostSchema>;
export type SiteBundleMeta = z.infer<typeof bundleMetaSchema>;
export type SiteBundle = z.infer<typeof siteBundleSchema>;

/** 供外部 AI 工具/校验器使用的 JSON Schema(由 zod 生成)。 */
export const SITE_BUNDLE_JSON_SCHEMA: Record<string, unknown> = siteBundleSchema.toJSONSchema() as Record<
  string,
  unknown
>;

// --- 常用键轻量帮助函数(供导出/UI 预览复用) ---

export function seoAllowGptBot(seo: Record<string, unknown>): boolean {
  return seo.allow_gptbot !== false;
}

export function seoAllowOaiSearchBot(seo: Record<string, unknown>): boolean {
  return seo.allow_oai_searchbot !== false;
}

export function seoDescription(seo: Record<string, unknown>): string {
  return typeof seo.description === 'string' ? seo.description : '';
}

export function contentIsEmpty(content: SiteContent): boolean {
  return (
    content.home.heroTitle === '' &&
    content.home.heroSubtitle === '' &&
    content.home.features.length === 0 &&
    content.download.intro === '' &&
    content.download.notes.length === 0 &&
    content.install.intro === '' &&
    content.install.steps.length === 0 &&
    content.faq.length === 0 &&
    content.articles.length === 0 &&
    content.releaseSummaries.length === 0
  );
}
