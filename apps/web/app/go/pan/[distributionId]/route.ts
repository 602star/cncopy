import {downloadRules} from '@/lib/site-rules'
import { guideRef } from '@/lib/conversions';
import { NextResponse } from 'next/server';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { getPanRedirect } from '@/lib/distributions';
import { recordRedirectEvent } from '@/lib/events';

export const runtime = 'nodejs';

const NOINDEX = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

/**
 * 网盘(PAN)渠道跳转(依据 V1_IMPLEMENTATION_PLAN.md §20.2)。
 *
 * 目标来自 DB 中已审批的 PAN Distribution;type/status/url 均校验通过后才
 * 允许 302,防止开放重定向与跨租户访问。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ distributionId: string }> },
): Promise<NextResponse> {
  const site = await resolvePrimarySiteForRoute();
  if(site&&!downloadRules(site.id).pan)return NextResponse.json({error:'channel_disabled',message:'本站已关闭此下载渠道'},{status:403})
    if (!site) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  const { distributionId } = await params;
  const id = Number(distributionId);
  if (!Number.isInteger(id) || id <= 0) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  const resolved = await getPanRedirect(site.projectId, id);
  if (!resolved) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  const ref = guideRef(new URL(request.url).searchParams.get('ref')) ?? undefined;
  if (resolved.confirmId) {
    const query = new URLSearchParams({ pan: String(resolved.confirmId) });
    if (ref) query.set('ref', ref);
    return new NextResponse(null, {
      status: 302,
      headers: { ...NOINDEX, Location: `/download?${query}#pan-downloads` },
    });
  }
  recordRedirectEvent({
    siteId: site.id,
    assetId: resolved.assetId,
    channel: 'pan',
    provider: resolved.provider,
    request,
    ref,
  });

  return NextResponse.redirect(resolved.url, { status: 302, headers: NOINDEX });
}
