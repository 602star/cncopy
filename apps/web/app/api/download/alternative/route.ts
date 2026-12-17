import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { matchingStableTag } from '@/lib/releases';
import { downloadRules } from '@/lib/site-rules';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';

export async function GET(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const platform = query.get('platform') ?? 'all';
  const arch = query.get('arch') ?? 'all';
  if (
    !['all', 'windows', 'macos', 'linux', 'android', 'other'].includes(platform) ||
    !['all', 'arm64', 'x64', 'x86', 'arm32', 'universal', 'other'].includes(arch)
  ) {
    return new Response(null, { status: 400 });
  }
  if (!checkRateLimit('alternative:' + site.id + ':' + clientIp(request), 60, 60_000).allowed)
    return new Response(null, { status: 429 });
  const rules = downloadRules(site.id);
  const tag = matchingStableTag(
    site.projectId,
    {
      direct: rules.direct,
      github: rules.github && site.githubVisibility !== 'DISABLED',
    },
    platform,
    arch,
    query.get('exclude') ?? undefined,
  );
  return Response.json(
    { tag },
    { headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' } },
  );
}
