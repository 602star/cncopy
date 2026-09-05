import { NextResponse } from 'next/server';
import { resolveSiteByHost } from '@/lib/site-resolver';
import { withHttpObserve } from '@/lib/observe';

export const runtime = 'nodejs';

/**
 * 当前 Host 的站点基础数据(依据 AI_DEVELOPMENT_SPEC.md 附录 API 表 GET /api/site)。
 * unknown/system/disabled 一律 404,绝不 fallback。
 */
export async function GET(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/site', 'GET', async () => {
    const host = request.headers.get('host');
    const resolution = await resolveSiteByHost(host);

    if (resolution.kind === 'primary') {
      return NextResponse.json({
        site_id: resolution.site.id,
        slug: resolution.site.slug,
        domain: resolution.site.domain,
        brand_name: resolution.site.brandName ?? resolution.site.nameZh,
      });
    }

    return NextResponse.json({ error: 'unknown_site' }, { status: 404 });
  });
}
