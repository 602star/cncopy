import { NextResponse } from 'next/server';
import { getAdViewableTarget, recordAdViewable } from '@/lib/ads';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { withHttpObserve } from '@/lib/observe';

export const runtime = 'nodejs';

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

/**
 * 广告 viewable 上报(依据 §24.5 viewable 语义)。
 * 客户端 IntersectionObserver 触发;站点作用域解析 + noindex + best-effort,不阻塞页面。
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/ad/viewable', 'POST', async () => {
    const site = await resolvePrimarySiteForRoute();
    if (!site) return new NextResponse('not found', { status: 404, headers: NOINDEX });

    let placementId: unknown;
    try {
      const body = (await request.json()) as { placementId?: unknown };
      placementId = body.placementId;
    } catch {
      return new NextResponse('bad request', { status: 400, headers: NOINDEX });
    }

    const id = Number(placementId);
    if (!Number.isInteger(id) || id <= 0) {
      return new NextResponse('not found', { status: 404, headers: NOINDEX });
    }

    const target = await getAdViewableTarget(site.id, id);
    if (!target) {
      return new NextResponse('not found', { status: 404, headers: NOINDEX });
    }

    await recordAdViewable(site.id, {
      campaignId: target.campaignId,
      placementId: id,
      slotKey: target.slotKey,
    });

    return new NextResponse(null, { status: 204, headers: NOINDEX });
  });
}
