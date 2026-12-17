import { createDb } from '@cncopy/db';
import { directoryPage } from '@/lib/directory';
import { getPool } from '@/lib/db';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
export async function GET(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return new Response(null, { status: 404 });
  if (!checkRateLimit('directory:' + site.id + ':' + clientIp(request), 90, 60000).allowed)
    return new Response(null, { status: 429 });
  const params = new URL(request.url).searchParams;
  return Response.json(
    directoryPage(createDb(getPool()), site.domain, {
      page: Number(params.get('page')),
      q: params.get('q') ?? '',
      group: params.get('group')?.slice(0, 128),
      popular: params.get('popular') === 'true',
    }),
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
