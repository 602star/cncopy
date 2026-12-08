import type { ResolvedSite } from '@cncopy/site-config';
import { brandOf, descriptionOf } from '@cncopy/site-config';

/**
 * 站点级 JSON-LD 结构化数据(依据 §23.5)。
 * 只输出与可见页面一致的客观信息(name/url/description),禁止编造
 * rating / review / download count。
 */

/**
 * 从 release 资产文件名推断支持的操作系统（用于 SoftwareApplication.operatingSystem）。
 * 仅基于明确、客观的扩展名/关键词，不猜测（裸 .zip/.tar.gz 不做推断）。
 */
export function inferOperatingSystems(assetNames: string[]): string[] {
  const os = new Set<string>();
  for (const name of assetNames) {
    const lower = name.toLowerCase();
    if (/\.(exe|msi)$/.test(lower) || lower.includes('windows') || lower.includes('win32') || lower.includes('win64')) {
      os.add('Windows');
    }
    if (/\.(dmg|pkg)$/.test(lower) || lower.includes('macos') || lower.includes('darwin') || lower.includes('osx')) {
      os.add('macOS');
    }
    if (/\.apk$/.test(lower) || lower.includes('android')) os.add('Android');
    if (/\.ipa$/.test(lower) || lower.includes('ios')) os.add('iOS');
    if (/\.(deb|rpm|appimage)$/.test(lower) || lower.includes('linux')) os.add('Linux');
  }
  return [...os].sort();
}

/** 免费开源许可白名单（归一化小写匹配）。用于判断 SoftwareApplication 是否可标 offers 0 元。 */
const FREE_OPEN_SOURCE_LICENSES = new Set([
  'mit', 'apache-2.0', 'apache 2.0', 'apache2', 'agpl-3.0', 'agpl-3.0-only',
  'gpl-2.0', 'gpl-3.0', 'gpl-2.0-only', 'gpl-3.0-only', 'lgpl-2.1', 'lgpl-3.0',
  'bsd-2-clause', 'bsd-3-clause', 'bsd', 'mpl-2.0', 'isc', 'unlicense', 'cc0-1.0', 'wtfpl',
]);

export function isFreeOpenSourceLicense(licenseName: string | null | undefined): boolean {
  if (!licenseName) return false;
  const norm = licenseName.trim().toLowerCase();
  return (
    FREE_OPEN_SOURCE_LICENSES.has(norm) ||
    norm.startsWith('mit ') ||
    norm.startsWith('gpl ') ||
    norm.startsWith('agpl ') ||
    norm.startsWith('lgpl ')
  );
}

export function buildSiteJsonLd(
  site: ResolvedSite,
  opts: { operatingSystem?: string[]; offersFree?: boolean } = {},
): Record<string, unknown> {
  const name = brandOf(site);
  const description = descriptionOf(site);
  const url = `https://${site.domain}/`;

  const logo =
    typeof site.seo.logo === 'string' && site.seo.logo.length > 0
      ? site.seo.logo
      : typeof site.logoUrl === 'string' && site.logoUrl.length > 0
        ? site.logoUrl
        : null;

  // sameAs：上游 GitHub 仓库 + 官网（均为同一实体的官方链接，帮 Google 建立品牌实体）。
  const sameAs: string[] = [];
  if (site.githubOwner && site.githubRepo) {
    sameAs.push(`https://github.com/${site.githubOwner}/${site.githubRepo}`);
  }
  const officialUrl = site.officialUrl?.trim();
  if (officialUrl && /^https?:\/\//i.test(officialUrl) && !sameAs.includes(officialUrl)) {
    sameAs.push(officialUrl);
  }

  const organization: Record<string, unknown> = {
    '@type': 'Organization',
    name,
    url,
  };
  if (logo) organization.logo = logo;
  if (sameAs.length > 0) organization.sameAs = sameAs;

  const website: Record<string, unknown> = {
    '@type': 'WebSite',
    name,
    url,
    description,
    // 站内搜索富摘要（Google sitelinks searchbox）。
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${url}search?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };

  const software: Record<string, unknown> = {
    '@type': 'SoftwareApplication',
    name,
    url,
    description,
    applicationCategory: 'UtilitiesApplication',
  };
  if (logo) {
    software.logo = logo;
    software.image = logo;
  }
  if (site.licenseName) software.license = site.licenseName;
  if (opts.operatingSystem && opts.operatingSystem.length > 0) {
    software.operatingSystem = opts.operatingSystem;
  }
  if (opts.offersFree) {
    software.offers = { '@type': 'Offer', price: '0', priceCurrency: 'CNY' };
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [organization, website, software],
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
  siteOpts?: { operatingSystem?: string[]; offersFree?: boolean },
): Record<string, unknown> {
  const siteLd = buildSiteJsonLd(site, siteOpts);
  const { '@context': _crumbCtx, ...crumbNode } = buildPageBreadcrumbList(breadcrumb);
  void _crumbCtx;
  const graph = [...(siteLd['@graph'] as Array<Record<string, unknown>>), crumbNode, ...extra];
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
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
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