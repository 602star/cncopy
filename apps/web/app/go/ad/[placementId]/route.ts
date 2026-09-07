import { NextResponse } from 'next/server';
import { isSafeHttpUrl } from '@cncopy/shared';
import { getAdClickTarget, recordAdClick } from '@/lib/ads';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';

export const runtime = 'nodejs';

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

/**
 * 广告点击跳转(依据 §24.5 click 语义):记录 click 事件后 302 到投放目标。
 * 目标 URL 经 scheme/host 校验,防止开放重定向。click 事件走内存缓冲批量写,
 * 不再每请求同步 INSERT,降低 SQLite 写锁热点。
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ placementId: string }> },
): Promise<NextResponse> {
  const site = await resolvePrimarySiteForRoute();
  if (!site) return new NextResponse('not found', { status: 404, headers: NOINDEX });

  const { placementId } = await params;
  const id = Number(placementId);
  if (!Number.isInteger(id) || id <= 0) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  const target = await getAdClickTarget(site.id, id);
  if (!target || !isSafeHttpUrl(target.targetUrl)) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  recordAdClick(site.id, {
    campaignId: target.campaignId,
    placementId: id,
    slotKey: target.slotKey,
  });

  return NextResponse.redirect(target.targetUrl, { status: 302, headers: NOINDEX });
}
