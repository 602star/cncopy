import type { ResolvedSite } from '@cncopy/site-config';
import { brandOf, descriptionOf } from '@cncopy/site-config';

/**
 * 站点级 JSON-LD 结构化数据(依据 §23.5)。
 * 只输出与可见页面一致的客观信息(name/url/description),禁止编造
 * rating / review / download count。
 */

export function buildSiteJsonLd(site: ResolvedSite): Record<string, unknown> {
  const name = brandOf(site);
  const description = descriptionOf(site);
  const url = `https://${site.domain}/`;

  const logo =
    typeof site.seo.logo === 'string' && site.seo.logo.length > 0
      ? site.seo.logo
      : null;

  const software: Record<string, unknown> = {
    '@type': 'SoftwareApplication',
    name,
    url,
    description,
    applicationCategory: 'UtilitiesApplication',
  };
  if (logo) software.logo = logo;

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        name,
        url,
        description,
      },
      software,
    ],
  };
}

export interface BreadcrumbItem {
  name: string;
  /** 可选，当前页面的完整 URL */
  url?: string;
}

/**
 * 页面级 BreadcrumbList JSON-LD(依据 §23.5)。
 * 按页面层级生成面包屑导航结构化数据，含当前页面。
 */
export function buildPageBreadcrumbList(
  items: BreadcrumbItem[],
): Record<string, unknown> {
  const listItems = items.map((item, i) => {
    const entry: Record<string, unknown> = {
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
    };
    if (item.url && i < items.length - 1) {
      entry.item = item.url;
    }
    return entry;
  });

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: listItems,
  };
}

/**
 * 合并站点级 JSON-LD、页面级 BreadcrumbList 与可选附加节点（FAQPage/Article 等）到单个 @graph。
 */
export function buildPageJsonLd(
  site: ResolvedSite,
  breadcrumb: BreadcrumbItem[],
  extra: Record<string, unknown>[] = [],
): Record<string, unknown> {
  const siteLd = buildSiteJsonLd(site);
  const crumb = buildPageBreadcrumbList(breadcrumb);
  const graph = [...(siteLd['@graph'] as Array<Record<string, unknown>>), crumb, ...extra];
  return { '@context': 'https://schema.org', '@graph': graph };
}

/**
 * 长尾文章 Article JSON-LD（谷歌富摘要支持）。
 * 只输出与可见页面一致的客观信息，不编造 author / rating。
 */
export function buildArticleJsonLd(
  site: ResolvedSite,
  article: { title: string; description: string; publishedAt?: string },
  url: string,
): Record<string, unknown> {
  const node: Record<string, unknown> = {
    '@type': 'Article',
    headline: article.title,
    description: article.description,
    url,
    inLanguage: 'zh-CN',
    publisher: {
      '@type': 'Organization',
      name: brandOf(site),
      url: `https://${site.domain}/`,
    },
  };
  if (article.publishedAt) node.datePublished = article.publishedAt;
  return node;
}

/**
 * FAQPage JSON-LD（谷歌富摘要，直接带来搜索结果富片段）。
 */
export function buildFaqPageJsonLd(
  faq: Array<{ q: string; a: string }>,
): Record<string, unknown> {
  return {
    '@type': 'FAQPage',
    mainEntity: faq.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  };
}