import {downloadRules} from '@/lib/site-rules'
import { requestMember, sameSitePost } from '@/lib/member';
import { conversionAttribution } from '@/lib/conversions';
import { TicketReplayConflict } from '@cncopy/services';
import { NextResponse } from 'next/server';
import { ErrorCode } from '@cncopy/shared';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { redeemForSite } from '@/lib/redeem';
import { checkRateLimit } from '@/lib/rate-limit';
import { recordRedeemEvent } from '@/lib/events';
import { clientIp } from '@/lib/client-ip';
import { withHttpObserve } from '@/lib/observe';
import { recordRateLimited } from '@cncopy/observability';

export const runtime = 'nodejs';

const NOINDEX = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

const REDEEM_LIMIT_PER_IP = 30;
const REDEEM_WINDOW_MS = 60_000;

function statusFor(code: string): number {
  switch (code) {
    case ErrorCode.ASSET_NOT_FOUND:
      return 404;
    case ErrorCode.REDEEM_SCOPE_MISMATCH:
    case ErrorCode.REDEEM_LIMIT_REACHED:
      return 403;
    case ErrorCode.REDEEM_INVALID:
    case ErrorCode.REDEEM_EXPIRED:
      return 400;
    case ErrorCode.UPSTREAM_UNAVAILABLE:
      return 503;
    default:
      return 500;
  }
}

/**
 * POST /api/redeem(依据 V1_IMPLEMENTATION_PLAN.md §21.4)。
 * body: { asset_id, code }。站点上下文来自 Host 解析;兑换在 db 层单事务内完成。
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/redeem', 'POST', async () => {
    const site = await resolvePrimarySiteForRoute(false);
    if(site&&!downloadRules(site.id).direct)return NextResponse.json({error:'channel_disabled',message:'本站已关闭此下载渠道'},{status:403})
    if (!site) {
      return new NextResponse('not found', { status: 404, headers: NOINDEX });
    }

    const body = await request.json().catch(() => null);
    const assetId = Number((body as { asset_id?: unknown } | null)?.asset_id);
    const code = typeof (body as { code?: unknown } | null)?.code === 'string' ? (body as { code: string }).code : '';
    const boundCodeId = body?.bound_code_id;
    const member = sameSitePost(request) ? requestMember(request, site.id) : null;
    const validCode = boundCodeId == null ? code.trim().length > 0 :
      member && Number.isSafeInteger(boundCodeId) && boundCodeId > 0 && !code;
    if (!Number.isInteger(assetId) || assetId <= 0 || !validCode) {
      return NextResponse.json({ error: ErrorCode.INVALID_ARGUMENT }, { status: 400, headers: NOINDEX });
    }

    const ip = clientIp(request);
    const rl = checkRateLimit(`redeem:${site.id}:${ip}`, REDEEM_LIMIT_PER_IP, REDEEM_WINDOW_MS);
    if (!rl.allowed) {
      recordRateLimited('web', 'redeem');
      const retryAfterSeconds = Math.max(1, Math.ceil(rl.retryAfterMs / 1000));
      return NextResponse.json(
        { error: ErrorCode.RATE_LIMITED, retry_after_seconds: retryAfterSeconds },
        { status: 429, headers: { ...NOINDEX, 'Retry-After': String(retryAfterSeconds) } },
      );
    }

    const result = redeemForSite({ memberId: member?.id, boundCodeId, conversionVisitId: conversionAttribution(request, site.id, body?.ref), projectId: site.projectId, siteId: site.id, assetId, code, requestKey: request.headers.get('Idempotency-Key') ?? undefined });
    if (result.kind === 'ok') {
      if (!result.replayed) recordRedeemEvent({ siteId: site.id, assetId, outcome: 'success', request });
      return NextResponse.json(
        {
          ticket: result.ticket,
          expires_at: result.expiresAt.toISOString(),
          max_requests: result.maxRequests,
          asset_id: result.assetId,
        },
        { headers: NOINDEX },
      );
    }

    recordRedeemEvent({ siteId: site.id, assetId, outcome: 'fail', errorCode: result.code, request });
    return NextResponse.json({ error: result.code }, { status: statusFor(result.code), headers: NOINDEX });
  }).catch(error => {
    if (error instanceof TicketReplayConflict) return NextResponse.json({ error: error.message }, { status: 409, headers: NOINDEX });
    throw error;
  });
}
