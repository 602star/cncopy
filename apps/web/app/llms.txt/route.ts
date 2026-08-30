import { buildLlmsTxt } from '@cncopy/shared';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { brandOf, descriptionOf } from '@/lib/seo-config';
import { listPublicReleases } from '@/lib/releases';

export const runtime = 'nodejs';

/**
 * 多租户 llms.txt(依据 §23.6):供 AI 搜索引擎理解的站点辅助说明,
 * 含版本列表供 AI 按 Release 深度理解。
 */
export async function GET(_request: Request): Promise<Response> {
  const site = await resolvePrimarySiteForRoute();
  if (!site) return new Response('not found', { status: 404 });

  const releases = await listPublicReleases(site.projectId);

  const body = buildLlmsTxt({
    siteName: brandOf(site),
    description: descriptionOf(site),
    baseUrl: `https://${site.domain}`,
    releases: releases.map((r) => ({
      tag: r.tag,
      name: r.name,
      publishedAt: r.publishedAt?.toISOString() ?? null,
    })),
  });

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
