import { buildRobotsTxt } from '@cncopy/seo';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { seoConfigFor } from '@/lib/seo-config';

export const runtime = 'nodejs';

/**
 * 多租户 robots.txt(依据 §23.3):按 Host 解析站点,敏感路径 disallow,
 * AI 爬虫开关来自 sites.seo_json。
 */
export async function GET(_request: Request): Promise<Response> {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return new Response('not found', { status: 404 });

  const cfg = seoConfigFor(site);
  const body = buildRobotsTxt({
    allowGptBot: cfg.allowGptBot,
    allowOaiSearchBot: cfg.allowOaiSearchBot,
    sitemapUrl: `https://${site.domain}/sitemap.xml`,
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
      Vary: 'Host',
    },
  });
}
