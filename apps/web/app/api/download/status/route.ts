import {downloadRules} from '@/lib/site-rules'
import { downloadAlternatives } from '@cncopy/services';
import { NextResponse } from 'next/server';
import {
  and,
  eq,
  desc,
  sql,
  createDb,
  downloadTickets,
  releaseAssets,
  releases,
  downloadAttempts,
} from '@cncopy/db';
import { hashTicketToken, ReleaseStatus } from '@cncopy/shared';
import { loadPlatformEnv } from '@cncopy/config';
import { getPool } from '@/lib/db';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { checkRateLimit } from '@/lib/rate-limit';
import { clientIp } from '@/lib/client-ip';

export const runtime = 'nodejs';
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};
export async function POST(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return NextResponse.json({ error: 'not_found' }, { status: 404, headers });
  const limit = checkRateLimit(`download-status:${site.id}:${clientIp(request)}`, 120, 60000);
  if (!limit.allowed)
    return NextResponse.json(
      { error: 'RATE_LIMITED' },
      { status: 429, headers: { ...headers, 'Retry-After': '5' } },
    );
  const body = await request.json().catch(() => null);
  if (
    typeof body?.ticket !== 'string' ||
    !/^[A-Za-z0-9_-]{20,512}$/.test(body.ticket) ||
    !Number.isSafeInteger(body.asset_id)
  ) {
    return NextResponse.json({ error: 'INVALID_ARGUMENT' }, { status: 400, headers });
  }
  const secret = loadPlatformEnv().TICKET_SIGNING_SECRET;
  if (!secret)
    return NextResponse.json({ error: 'UPSTREAM_UNAVAILABLE' }, { status: 503, headers });
  const db = createDb(getPool());
  const ticket = db
    .select({
      id: downloadTickets.id,
      asset_id: downloadTickets.asset_id,
      status: downloadTickets.status,
      expires_at: downloadTickets.expires_at,
      max_requests: downloadTickets.max_requests,
      consumed_at: downloadTickets.consumed_at,
      pending: sql<number>`(SELECT COUNT(*) FROM download_request_charges WHERE ticket_id=${downloadTickets.id} AND pending>0)`,
    })
    .from(downloadTickets)
    .where(
      and(
        eq(downloadTickets.token_hash, hashTicketToken(secret, body.ticket)),
        eq(downloadTickets.site_id, site.id),
        eq(downloadTickets.asset_id, body.asset_id),
      ),
    )
    .get();
  if (!ticket) return NextResponse.json({ error: 'TICKET_NOT_FOUND' }, { status: 404, headers });
  const asset = db
    .select({ projectId: releaseAssets.project_id, status: releases.status, draft: releases.draft })
    .from(releaseAssets)
    .innerJoin(releases, eq(releases.id, releaseAssets.release_id))
    .where(and(eq(releaseAssets.withdrawn, false), eq(releaseAssets.id, ticket.asset_id), eq(releases.project_id, site.projectId)))
    .get();
  if (
    !asset ||
    asset.projectId !== site.projectId ||
    asset.draft ||
    ![ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE].includes(
      asset.status as 'ACTIVE' | 'PRERELEASE',
    )
  ) {
    return NextResponse.json({ error: 'ASSET_NOT_FOUND' }, { status: 410, headers });
  }
  const attempts = db
    .select()
    .from(downloadAttempts)
    .where(eq(downloadAttempts.ticket_id, ticket.id))
    .orderBy(desc(downloadAttempts.started_at), desc(sql`rowid`))
    .limit(16)
    .all();
  const now = Date.now();
  const active = attempts.find(
    (a) => ['preparing', 'transferring'].includes(a.state) && now - a.updated_at.getTime() < 30000,
  );
  const latest = active ?? attempts[0];
  const stale =
    latest &&
    ['preparing', 'transferring'].includes(latest.state) &&
    now - latest.updated_at.getTime() >= 30000;
  const reason =
    ticket.expires_at.getTime() <= now
      ? 'TICKET_EXPIRED'
      : ticket.status !== 'ACTIVE'
        ? 'TICKET_INACTIVE'
        : !ticket.pending && (ticket.max_requests <= 0 || ticket.consumed_at)
          ? 'TICKET_EXHAUSTED'
          : null;
  const state =
    ticket.pending && !active ? 'settling' : stale ? 'unknown' : (latest?.state ?? 'ready');
  const alternatives =
    state === 'failed' || state === 'unknown'
      ? (await downloadAlternatives(db,site.projectId,ticket.asset_id)).filter(a=>downloadRules(site.id)[a.channel])
      : [];
  return NextResponse.json(
    {
      alternatives,
      valid: !reason,
      reason,
      pending_requests: ticket.pending,
      refunded: !!latest?.refunded,
      expires_at: ticket.expires_at.toISOString(),
      remaining_requests: ticket.max_requests,
      state,
      outcome: latest?.outcome ?? null,
      is_range: latest?.is_range ?? false,
      bytes_sent: latest?.bytes_sent ?? 0,
      attempt_id: latest?.id ?? null,
      attempt_updated_at: latest?.updated_at.toISOString() ?? null,
    },
    { headers },
  );
}
