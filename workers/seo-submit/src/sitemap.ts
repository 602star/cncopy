import { buildSitemapXml, type SitemapEntry } from '@cncopy/shared';

/** 站点内可被外部搜索引擎收录的静态公开路径(与 sitemap.xml 保持一致)。 */
export const STATIC_PATHS = ['/', '/download', '/releases', '/install', '/faq'];

/** 计算站点在某主机下的绝对 URL。 */
export function canonicalUrl(domain: string, path: string): string {
  const base = domain.replace(/\/+$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  return `https://${base}${p === '/' ? '/' : p}`;
}

/** 单站 sitemap 内容(纯函数,便于单测,不依赖 DB)。 */
export function siteSitemap(domain: string, releaseUrls: SitemapEntry[]): string {
  const entries: SitemapEntry[] = STATIC_PATHS.map((p) => ({ loc: canonicalUrl(domain, p) }));
  entries.push(...releaseUrls);
  return buildSitemapXml(entries);
}