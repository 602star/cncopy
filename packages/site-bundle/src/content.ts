import { z } from 'zod';

/**
 * 站点中文内容的唯一事实源(依据 V1_IMPLEMENTATION_PLAN.md §19.2)。
 *
 * 内容以结构化 JSON 存于 `content/sites/<slug>/site-content.json`,
 * 由 SSR 在服务端读取;禁止实时抓官网在线翻译。
 *
 * 此处同时提供:
 *  - 规范 TS 类型(供 web/admin 复用);
 *  - 严格 zod schema(供 SiteBundle 校验与 AI 生成门禁);
 *  - 宽松解析 parseSiteContent(读取既有文件时容忍缺字段,回退空值);
 *  - 确定性序列化 serializeSiteContent(固定键序 + 2 空格缩进 + 末尾换行)。
 */

export interface FeatureItem {
  title: string;
  body: string;
  /** 可选图标键(见 web 端 ICON_MAP),为空时按索引回退循环图标。 */
  icon?: string;
}

export interface HomeContent {
  heroTitle: string;
  heroSubtitle: string;
  heroImage: string;
  features: FeatureItem[];
}

export interface DownloadContent {
  intro: string;
  notes: string[];
  /** 兑换码购买入口(外部平台,可空)。非空时在「无兑换码」态展示「去购买」引导。 */
  purchaseUrl: string;
}

export interface InstallStep {
  title: string;
  body: string;
}

export interface InstallContent {
  intro: string;
  steps: InstallStep[];
}

export interface FaqItem {
  q: string;
  a: string;
}

/** 标准页(关于/隐私)通用结构。 */
export interface StandardPageContent {
  title: string;
  intro: string;
  body: string;
}

export interface ContactContent {
  title: string;
  intro: string;
  email: string;
  note: string;
}

/** 长尾文章（教程/对比/排障），用于覆盖搜索意图长尾词。 */
export interface Article {
  /** URL 安全 slug，如 'backup-guide'。 */
  slug: string;
  title: string;
  /** 列表页与 meta description 用的摘要。 */
  description: string;
  /** Markdown 正文。 */
  body: string;
  /** 长尾关键词。 */
  keywords: string[];
  /** 发布日期（YYYY-MM-DD），空字符串表示无日期。 */
  publishedAt: string;
}

/** 版本中文摘要（tag → 摘要），用于 release 详情页中文展示与 SEO description。 */
export interface ReleaseSummary {
  tag: string;
  summary: string;
  sourceHash?: string;
}

export interface SiteContent {
  home: HomeContent;
  download: DownloadContent;
  install: InstallContent;
  faq: FaqItem[];
  about: StandardPageContent;
  privacy: StandardPageContent;
  contact: ContactContent;
  articles: Article[];
  releaseSummaries: ReleaseSummary[];
}

// --- 严格 zod schema(供 bundle 校验;拒绝未知字段,保证确定性) ---

const featureItemSchema = z
  .object({ title: z.string(), body: z.string(), icon: z.string().optional() })
  .strict();

const homeContentSchema = z
  .object({
    heroTitle: z.string(),
    heroSubtitle: z.string(),
    heroImage: z.string(),
    features: z.array(featureItemSchema),
  })
  .strict();

const downloadContentSchema = z
  .object({ intro: z.string(), notes: z.array(z.string()), purchaseUrl: z.string() })
  .strict();

const installStepSchema = z
  .object({ title: z.string(), body: z.string() })
  .strict();

const installContentSchema = z
  .object({ intro: z.string(), steps: z.array(installStepSchema) })
  .strict();

const faqItemSchema = z.object({ q: z.string(), a: z.string() }).strict();

const standardPageContentSchema = z
  .object({ title: z.string(), intro: z.string(), body: z.string() })
  .strict();

const contactContentSchema = z
  .object({ title: z.string(), intro: z.string(), email: z.string(), note: z.string() })
  .strict();

const articleSchema = z
  .object({
    slug: z.string().min(1).max(100).regex(/^[a-z0-9-]+$/, 'article.slug 只能包含小写字母、数字、连字符'),
    title: z.string().min(1),
    description: z.string(),
    body: z.string(),
    keywords: z.array(z.string()),
    publishedAt: z.string(),
  })
  .strict();

const releaseSummarySchema = z.object({ tag: z.string().min(1), summary: z.string(), sourceHash: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();

export const siteContentSchema = z
  .object({
    home: homeContentSchema,
    download: downloadContentSchema,
    install: installContentSchema,
    faq: z.array(faqItemSchema),
    about: standardPageContentSchema,
    privacy: standardPageContentSchema,
    contact: contactContentSchema,
    articles: z.array(articleSchema),
    releaseSummaries: z.array(releaseSummarySchema),
  })
  .strict();

export type SiteContentSchema = z.infer<typeof siteContentSchema>;

export const emptyContent: SiteContent = {
  home: { heroTitle: '', heroSubtitle: '', heroImage: '', features: [] },
  download: { intro: '', notes: [], purchaseUrl: '' },
  install: { intro: '', steps: [] },
  faq: [],
  about: { title: '关于本站', intro: '', body: '' },
  privacy: { title: '隐私政策', intro: '', body: '' },
  contact: { title: '联系我们', intro: '', email: '', note: '' },
  articles: [],
  releaseSummaries: [],
};

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * 宽松解析内容对象:缺字段/类型错误一律回退空值,保证站点仍可渲染。
 * 与既有 apps/web/lib/site-content.ts 的 loadSiteContent 行为等价。
 */
export function parseSiteContent(input: unknown): SiteContent {
  const raw = asRecord(input);
  const home = asRecord(raw.home);
  const download = asRecord(raw.download);
  const install = asRecord(raw.install);
  const about = asRecord(raw.about);
  const privacy = asRecord(raw.privacy);
  const contact = asRecord(raw.contact);

  const toItems = (arr: unknown): Array<{ title: string; body: string; icon?: string }> =>
    Array.isArray(arr)
      ? (arr as Array<Record<string, unknown>>).map((f) => {
          const icon = asString(f?.icon);
          const item: { title: string; body: string; icon?: string } = {
            title: asString(f?.title),
            body: asString(f?.body),
          };
          if (icon) item.icon = icon;
          return item;
        })
      : [];

  return {
    home: {
      heroTitle: asString(home.heroTitle),
      heroSubtitle: asString(home.heroSubtitle),
      heroImage: asString(home.heroImage),
      features: toItems(home.features),
    },
    download: {
      intro: asString(download.intro),
      notes: asStringArray(download.notes),
      purchaseUrl: asString(download.purchaseUrl),
    },
    install: {
      intro: asString(install.intro),
      steps: toItems(install.steps),
    },
    faq: Array.isArray(raw.faq)
      ? (raw.faq as Array<Record<string, unknown>>).map((f) => ({
          q: asString(f?.q),
          a: asString(f?.a),
        }))
      : [],
    about: {
      title: asString(about.title) || '关于本站',
      intro: asString(about.intro),
      body: asString(about.body),
    },
    privacy: {
      title: asString(privacy.title) || '隐私政策',
      intro: asString(privacy.intro),
      body: asString(privacy.body),
    },
    contact: {
      title: asString(contact.title) || '联系我们',
      intro: asString(contact.intro),
      email: asString(contact.email),
      note: asString(contact.note),
    },
    articles: Array.isArray(raw.articles)
      ? (raw.articles as Array<Record<string, unknown>>)
          .map((a) => ({
            slug: asString(a?.slug),
            title: asString(a?.title),
            description: asString(a?.description),
            body: asString(a?.body),
            keywords: asStringArray(a?.keywords),
            publishedAt: asString(a?.publishedAt),
          }))
          .filter((a) => a.slug && a.title)
      : [],
    releaseSummaries: Array.isArray(raw.releaseSummaries)
      ? (raw.releaseSummaries as Array<Record<string, unknown>>)
          .map((s) => ({ tag: asString(s?.tag), summary: asString(s?.summary), ...(typeof s?.sourceHash === 'string' && /^[a-f0-9]{64}$/.test(s.sourceHash) ? { sourceHash: s.sourceHash } : {}) }))
          .filter((s) => s.tag && s.summary)
      : [],
  };
}

/** 确定性序列化:固定键序(按对象定义顺序)、2 空格缩进、UTF-8、末尾换行。 */
export function serializeSiteContent(content: SiteContent): string {
  return `${JSON.stringify(content, null, 2)}\n`;
}
