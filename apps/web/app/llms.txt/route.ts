import { buildLlmsTxt } from '@cncopy/seo';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { brandOf, descriptionOf } from '@/lib/seo-config';
import { listPublicReleases } from '@/lib/releases';
import { loadSiteContent } from '@/lib/site-content';

export const runtime = 'nodejs';

/**
 * 多租户 llms.txt(依据 §23.6):供 AI 搜索引擎理解的站点辅助说明,
 * 含版本列表、教程文章与安装步骤供 AI 按内容深度理解。
 */
export async function GET(_request: Request): Promise<Response> {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return new Response('not found', { status: 404 });

  const releases = await listPublicReleases(site.projectId);
  const content = await loadSiteContent({ id: site.id, slug: site.slug }, true);

  const body = buildLlmsTxt({
    siteName: brandOf(site),
    description: descriptionOf(site),
    baseUrl: `https://${site.domain}`,
    releases: releases.map((r) => ({
      tag: r.tag,
      name: r.name,
      publishedAt: r.publishedAt?.toISOString() ?? null,
    })),
    articles: content.articles.map((a) => ({
      slug: a.slug,
      title: a.title,
      description: a.description,
    })),
    installSteps: content.install.steps.map((s) => ({ title: s.title, body: s.body })),
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600',
      Vary: 'Host',
    },
  });
}
