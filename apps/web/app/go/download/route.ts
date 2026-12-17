import { NextResponse } from 'next/server';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { guideRef, recordGuideDownloadClick } from '@/lib/conversions';
import { checkRateLimit } from '@/lib/rate-limit';
import { clientIp } from '@/lib/client-ip';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  };
  const site = await resolvePrimarySiteForRoute();
  if (!site) return new NextResponse('not found', { status: 404, headers });
  const ref = guideRef(new URL(request.url).searchParams.get('ref'));
  if (ref && checkRateLimit(`guide-click:${site.id}:${clientIp(request)}`, 120, 60_000).allowed) {
    recordGuideDownloadClick(request, site.id, ref);
  }
  // standalone 下 request.url 的主机可能是容器监听地址，站内跳转由浏览器保留当前域名和端口。
  const location = ref ? `/download?${new URLSearchParams({ ref })}` : '/download';
  return new NextResponse(null, { status: 302, headers: { ...headers, Location: location } });
}
