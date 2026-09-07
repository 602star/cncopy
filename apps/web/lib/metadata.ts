import type { Metadata } from 'next';
import type { ResolvedSite } from '@cncopy/site-config';
import { seoConfigFor } from '@cncopy/site-config';

/**
 * 站点级 SEO 元数据(依据 V1_IMPLEMENTATION_PLAN.md §11 / §23)。
 *
 * 优先使用 sites.seo_json 中的覆盖值,回退到品牌名与通用描述;
 * canonical 使用 PRIMARY Host(生产为 https)。
 */

function brandOf(site: ResolvedSite): string {
  return site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
}

export function siteCanonicalUrl(site: ResolvedSite, path = '/'): string {
  const base = site.domain.replace(/\/+$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  return `https://${base}${p === '/' ? '/' : p}`;
}

export function buildSiteMetadata(
  site: ResolvedSite,
  opts: {
    title?: string;
    description?: string;
    path?: string;
    keywords?: string[];
    /** Open Graph 类型，教程页应为 'article'。 */
    type?: 'website' | 'article';
    /** 文章发布日期，type='article' 时输出 og:article:published_time。 */
    publishedTime?: string;
  } = {},
): Metadata {
  const brand = brandOf(site);
  const seoTitle = typeof site.seo.title === 'string' ? site.seo.title : undefined;
  const seoDescription =
    typeof site.seo.description === 'string' ? site.seo.description : undefined;

  // 默认标题带功能词（“下载/安装教程/更新日志”），提高搜索意图命中。
  const title = opts.title ?? seoTitle ?? `${brand}下载安装教程 - 官方中文站`;
  const description =
    opts.description ??
    seoDescription ??
    `${brand} 官方中文站:软件下载、更新日志、安装教程与常见问题。`;

  // keywords：opts 优先，回退 seo_json.keywords（数组）。
  const seoKeywords = Array.isArray(site.seo.keywords)
    ? site.seo.keywords.filter((k): k is string => typeof k === 'string')
    : [];
  const keywords = opts.keywords && opts.keywords.length > 0 ? opts.keywords : seoKeywords;

  // 站点级 noindex 开关与 robots.txt 的 AI 爬虫策略对齐:noindex 时整站禁收录。
  const seoCfg = seoConfigFor(site);

  const canonical = siteCanonicalUrl(site, opts.path);
  // og:image 回退链：seo_json.og_image → seo_json.logo → site.logoUrl。
  const ogImage =
    typeof site.seo.og_image === 'string' && site.seo.og_image.length > 0
      ? site.seo.og_image
      : typeof site.seo.logo === 'string' && site.seo.logo.length > 0
        ? site.seo.logo
        : site.logoUrl
          ? site.logoUrl
          : null;

  const openGraphImages = ogImage ? [{ url: ogImage, alt: brand }] : undefined;

  return {
    title,
    description,
    keywords: keywords.length > 0 ? keywords : undefined,
    alternates: {
      canonical,
      types: { 'application/rss+xml': `${siteCanonicalUrl(site)}feed.xml` },
    },
    robots: seoCfg.noindex
      ? { index: false, follow: true }
      : { index: true, follow: true },
    openGraph: {
      type: opts.type ?? 'website',
      url: canonical,
      siteName: brand,
      title,
      description,
      locale: 'zh_CN',
      ...(openGraphImages ? { images: openGraphImages } : {}),
      ...(opts.publishedTime ? { publishedTime: opts.publishedTime } : {}),
    },
    twitter: {
      card: ogImage ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(openGraphImages ? { images: openGraphImages } : {}),
    },
  };
}
