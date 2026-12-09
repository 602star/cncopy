import { buildSitemapXml, type SitemapEntry } from '@cncopy/seo';
import { listPublicReleases } from '@/lib/releases';
import { loadSiteContent } from '@/lib/site-content';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { siteCanonicalUrl } from '@/lib/metadata';

export const runtime = 'nodejs';

const STATIC_PATHS = [
  '/',
  '/download',
  '/releases',
  '/install',
  '/guides',
  '/faq',
  '/about',
  '/privacy',
  '/contact',
];

/**
 * 多租户 sitemap.xml(依据 §23.4):只包含 canonical + public + indexable URL,
 * lastmod 使用真实更新时间(release 用 published_at)。
 */
export async function GET(_request: Request): Promise<Response> {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return new Response('not found', { status: 404 });

  const releases = await listPublicReleases(site.projectId);
  const latestLastmod = releases.find((r) => r.publishedAt)?.publishedAt?.toISOString().slice(0, 10);

  const content = await loadSiteContent({ id: site.id, slug: site.slug }, true);

  const staticEntries: SitemapEntry[] = STATIC_PATHS.map((p) => {
    const entry: SitemapEntry = { loc: siteCanonicalUrl(site, p) };
    if (p === '/releases' && latestLastmod) entry.lastmod = latestLastmod;
    return entry;
  });

  const articleEntries: SitemapEntry[] = content.articles.map((a) => {
    const entry: SitemapEntry = {
      loc: siteCanonicalUrl(site, `/guides/${encodeURIComponent(a.slug)}`),
    };
    if (a.publishedAt) entry.lastmod = a.publishedAt;
    return entry;
  });

  const releaseEntries: SitemapEntry[] = releases.map((r) => {
    const entry: SitemapEntry = {
      loc: siteCanonicalUrl(site, `/releases/${encodeURIComponent(r.tag)}`),
    };
    if (r.publishedAt) entry.lastmod = r.publishedAt.toISOString().slice(0, 10);
    return entry;
  });

  const body = buildSitemapXml([...staticEntries, ...articleEntries, ...releaseEntries]);
  return new Response(body, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
      Vary: 'Host',
    },
  });
}
