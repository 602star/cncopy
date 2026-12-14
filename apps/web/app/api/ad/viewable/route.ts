import { NextResponse } from 'next/server';
import { getAdViewableTarget, recordAdViewable, recordAdRendered } from '@/lib/ads';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { withHttpObserve } from '@/lib/observe';
import { recordRateLimited } from '@cncopy/observability';

export const runtime = 'nodejs';

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
const VIEWABLE_LIMIT_PER_IP = 120;
const VIEWABLE_WINDOW_MS = 60_000;

/**
 * 广告可见事件与客户端频控后的实际投放上报。
 * 客户端 IntersectionObserver 触发;站点作用域解析 + 限流 + noindex + best-effort,不阻塞页面。
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/ad/viewable', 'POST', async () => {
    const site = await resolvePrimarySiteForRoute();
    if (!site) return new NextResponse('not found', { status: 404, headers: NOINDEX });

    const ip = clientIp(request);
    const rl = checkRateLimit(`ad-viewable:${site.id}:${ip}`, VIEWABLE_LIMIT_PER_IP, VIEWABLE_WINDOW_MS);
    if (!rl.allowed) {
      recordRateLimited('web', 'ad_viewable');
      return new NextResponse('rate limited', {
        status: 429,
        headers: { ...NOINDEX, 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
      });
    }

    let rendered = false;
    let placementId: unknown;
    try {
      const body = (await request.json()) as { placementId?: unknown; event?: unknown };
      if (body?.event !== undefined && body.event !== 'rendered' && body.event !== 'viewable') {
        return new NextResponse('bad request', { status: 400, headers: NOINDEX });
      }
      rendered = body.event === 'rendered';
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

    const record = rendered ? recordAdRendered : recordAdViewable;
    record(site.id, {
      campaignId: target.campaignId,
      placementId: id,
      slotKey: target.slotKey,
    });

    return new NextResponse(null, { status: 204, headers: NOINDEX });
  });
}
