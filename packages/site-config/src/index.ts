import type { ProjectVisibility } from '@cncopy/shared';

/**
 * 渲染一个站点页面所需的完整上下文(来自 DB,跨站绝不串数据)。
 * 提取到独立包供 web/admin 及其他消费者复用。
 */
export interface ResolvedSite {
  id: number;
  projectId: number;
  /** 内容目录键:优先 sites.slug,回退 projects.key。 */
  slug: string;
  projectKey: string;
  projectName: string;
  domain: string;
  /** 下载域名(sites.download_domain),为空时回退 domain。用于高速直链入口。 */
  downloadDomain: string | null;
  nameZh: string | null;
  brandName: string | null;
  locale: string;
  /** 品牌 Logo 图片 URL(sites.logo_url),为空时回退首字母方块。 */
  logoUrl: string | null;
  /** 项目 GitHub 可见性,决定「官方下载」按钮语义(§10 / §20.5)。 */
  githubVisibility: ProjectVisibility;
  /** 上游项目许可名(projects.license_name),用于 SoftwareApplication license 与免费判断。 */
  licenseName: string | null;
  /** 上游官网(projects.official_url),用于 Organization.sameAs。 */
  officialUrl: string | null;
  /** 上游官方文档(projects.docs_url),用于页脚「官方文档」外链。 */
  docsUrl: string | null;
  /** 上游 GitHub owner(projects.github_owner),与 githubRepo 组合为 sameAs 链接。 */
  githubOwner: string | null;
  /** 上游 GitHub repo(projects.github_repo),与 githubOwner 组合为 sameAs 链接。 */
  githubRepo: string | null;
  announcement?: { text: string; url?: string | null; start?: string | null; end?: string | null } | null;
  theme: Record<string, unknown>;
  seo: Record<string, unknown>;
  analytics: Record<string, unknown>;
}

/**
 * 站点级 SEO 配置(依据 §23.6):从 sites.seo_json 读取 AI 爬虫开关与索引开关。
 */
export interface SiteSeoConfig {
  allowGptBot: boolean;
  allowOaiSearchBot: boolean;
  /** 站点级 noindex 开关(seo_json.noindex === true 时禁止收录)。 */
  noindex: boolean;
}

export function seoConfigFor(site: ResolvedSite): SiteSeoConfig {
  const seo = site.seo ?? {};
  return {
    allowGptBot: seo.allow_gptbot !== false,
    allowOaiSearchBot: seo.allow_oai_searchbot !== false,
    noindex: seo.noindex === true,
  };
}

export function brandOf(site: ResolvedSite): string {
  return site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
}

export function descriptionOf(site: ResolvedSite): string {
  const seo = site.seo ?? {};
  if (typeof seo.description === 'string' && seo.description.length > 0) return seo.description;
  return `${brandOf(site)} 官方中文站:软件下载、更新日志、安装教程与常见问题。`;
}

/**
 * 站点级分析配置(依据 §24.1):从 sites.analytics_json 读取 Umami website id。
 * 未配置则不注入脚本;script 以 defer 加载,不阻塞渲染。
 */
export interface UmamiConfig {
  websiteId: string;
  scriptUrl: string;
}

export function umamiConfigFor(site: ResolvedSite): UmamiConfig | null {
  const analytics = site.analytics ?? {};
  const websiteId = typeof analytics.umami_website_id === 'string' ? analytics.umami_website_id : '';
  if (!websiteId) return null;
  const scriptUrl =
    typeof analytics.umami_script_url === 'string' && analytics.umami_script_url.length > 0
      ? analytics.umami_script_url
      : 'https://cloud.umami.is/script.js';
  return { websiteId, scriptUrl };
}