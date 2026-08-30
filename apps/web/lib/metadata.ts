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
  opts: { title?: string; description?: string; path?: string } = {},
): Metadata {
  const brand = brandOf(site);
  const seoTitle = typeof site.seo.title === 'string' ? site.seo.title : undefined;
  const seoDescription =
    typeof site.seo.description === 'string' ? site.seo.description : undefined;

  const title = opts.title ?? seoTitle ?? `${brand} - 官方中文站`;
  const description =
    opts.description ??
    seoDescription ??
    `${brand} 官方中文站:软件下载、更新日志、安装教程与常见问题。`;

  // 站点级 noindex 开关与 robots.txt 的 AI 爬虫策略对齐:noindex 时整站禁收录。
  const seoCfg = seoConfigFor(site);

  const canonical = siteCanonicalUrl(site, opts.path);
  const ogImage =
    typeof site.seo.og_image === 'string' && site.seo.og_image.length > 0
      ? site.seo.og_image
      : null;

  const openGraphImages = ogImage ? [{ url: ogImage, alt: brand }] : undefined;

  return {
    title,
    description,
    alternates: {
      canonical,
      types: { 'application/rss+xml': `${siteCanonicalUrl(site)}feed.xml` },
    },
    robots: seoCfg.noindex
      ? { index: false, follow: true }
      : { index: true, follow: true },
    openGraph: {
      type: 'website',
      url: canonical,
      siteName: brand,
      title,
      description,
      locale: 'zh_CN',
      ...(openGraphImages ? { images: openGraphImages } : {}),
    },
    twitter: {
      card: ogImage ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(openGraphImages ? { images: openGraphImages } : {}),
    },
  };
}
