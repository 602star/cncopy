import { NextResponse } from 'next/server';
import { recordConversionVisit } from '@cncopy/db';
import { previewSecretFromEnv } from '@cncopy/shared/preview';
import { resolvePrimarySiteForRoute, isPreviewRequest } from '@/lib/site-context';
import { loadSiteContent } from '@/lib/site-content';
import { getConversionDb } from '@/lib/conversion-db';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { guideRef } from '@/lib/conversions';
import {
  CONVERSION_COOKIE,
  CONVERSION_SESSION_SECONDS,
  conversionCookie,
  conversionSessionHash,
  createConversionSession,
} from '@/lib/conversion-session';
import { isLocalHost } from '@/lib/download-origin';

export const runtime = 'nodejs';
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};
export async function POST(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site || (await isPreviewRequest())) return new NextResponse(null, { status: 204, headers });
  if (/bot|crawler|spider|slurp/i.test(request.headers.get('user-agent') ?? ''))
    return new NextResponse(null, { status: 204, headers });
  const limit = checkRateLimit(`guide-visit:${site.id}:${clientIp(request)}`, 60, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: 'RATE_LIMITED' }, { status: 429, headers });
  const body = await request.json().catch(() => null);
  const slug = guideRef(body?.slug);
  if (!slug) return NextResponse.json({ error: 'INVALID_ARGUMENT' }, { status: 400, headers });
  const content = await loadSiteContent({ id: site.id, slug: site.slug }, true);
  const guide = content.articles.find((article) => article.slug === slug);
  if (!guide) return NextResponse.json({ error: 'GUIDE_NOT_FOUND' }, { status: 404, headers });
  try {
    const secret = previewSecretFromEnv();
    let cookie = conversionCookie(request);
    let hash = conversionSessionHash(secret, cookie, site.id);
    const fresh = !hash;
    if (!hash) {
      cookie = createConversionSession(secret);
      hash = conversionSessionHash(secret, cookie, site.id)!;
    }
    recordConversionVisit(getConversionDb(), {
      siteId: site.id,
      visitorHash: hash,
      slug,
      title: guide.title,
    });
    const response = NextResponse.json({ ok: true }, { headers });
    if (fresh)
      response.cookies.set(CONVERSION_COOKIE, cookie!, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production' && !isLocalHost(request.headers.get('host')),
        maxAge: CONVERSION_SESSION_SECONDS,
      });
    return response;
  } catch {
    return NextResponse.json({ error: 'TRACKING_UNAVAILABLE' }, { status: 503, headers });
  }
}
