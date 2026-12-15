import {downloadRules} from '@/lib/site-rules'
import { NextResponse } from 'next/server';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { getGithubRedirectUrl } from '@/lib/distributions';
import { recordRedirectEvent } from '@/lib/events';

export const runtime = 'nodejs';

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

/**
 * GitHub 官方渠道跳转(依据 V1_IMPLEMENTATION_PLAN.md §20.2)。
 *
 * 目标来自 DB 中已审批的 GITHUB Distribution(回退到资产直链),绝不接受
 * 用户 `?url=` 参数;目标 URL 经过 scheme/host 校验后才允许 302。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ assetId: string }> },
): Promise<NextResponse> {
  const site = await resolvePrimarySiteForRoute();
  if(site&&!downloadRules(site.id).github)return NextResponse.json({error:'channel_disabled',message:'本站已关闭此下载渠道'},{status:403})
    if (!site) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  const { assetId } = await params;
  const id = Number(assetId);
  if (!Number.isInteger(id) || id <= 0) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  const target = await getGithubRedirectUrl(site.projectId, id);
  if (!target) {
    return new NextResponse('not found', { status: 404, headers: NOINDEX });
  }

  // SEO 长尾文章(/guides/<slug>)的下载 CTA 会带 ?ref=<slug>；透传为归因来源，
  // 使即使浏览器未携带 Referer 也能归因到具体文章。
  const ref = new URL(request.url).searchParams.get('ref');
  recordRedirectEvent({
    siteId: site.id,
    assetId: id,
    channel: 'github',
    request,
    ...(ref ? { ref: ref.slice(0, 128) } : {}),
  });

  return NextResponse.redirect(target, { status: 302, headers: NOINDEX });
}
