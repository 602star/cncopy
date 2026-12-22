import { NextResponse } from 'next/server';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { listPublicReleaseRangeBodies } from '@/lib/releases';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const site = await resolvePrimarySiteForRoute();
  if (!site) {
    return NextResponse.json({ error: 'site_not_found' }, { status: 404 });
  }
  const url = new URL(request.url);
  const from = (url.searchParams.get('from') ?? '').trim();
  const to = (url.searchParams.get('to') ?? '').trim();
  if (!from || !to) {
    return NextResponse.json({ error: 'missing_tags' }, { status: 400 });
  }
  const items = await listPublicReleaseRangeBodies(site.projectId, from, to);
  return NextResponse.json(
    {
      releases: items.map((r) => ({
        id: r.id,
        tag: r.tag,
        name: r.name,
        issueNote: r.issueNote ?? null,
        body: r.body ?? null,
        publishedAt: r.publishedAt?.toISOString() ?? null,
        prerelease: r.prerelease,
      })),
    },
    {
      headers: { 'Cache-Control': 'public, max-age=60' },
    },
  );
}
