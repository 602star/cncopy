import {downloadRules} from '@/lib/site-rules'
import { requestMember, sameSitePost } from '@/lib/member';
import { conversionAttribution } from '@/lib/conversions';
import { TicketReplayConflict } from '@cncopy/services';
import { NextResponse } from 'next/server';
import { ErrorCode } from '@cncopy/shared';
import { recordRateLimited } from '@cncopy/observability';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { checkRateLimit } from '@/lib/rate-limit';
import { clientIp } from '@/lib/client-ip';
import { withHttpObserve } from '@/lib/observe';
import { recordFreeDirectEvent } from '@/lib/events';
import {
  freeDirectSecrets,
  replayFreeDirect,
  getFreeDirectConfig,
  issueFreeDirectForSite,
  resolveVisitorId,
  sanitizeFingerprint,
  verifyTurnstileToken,
  VISITOR_COOKIE_NAME,
} from '@/lib/free-direct';

export const runtime = 'nodejs';

const NOINDEX = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

const FREE_TICKET_LIMIT_PER_IP = 20;
const FREE_TICKET_WINDOW_MS = 60_000;

function statusFor(code: string): number {
  switch (code) {
    case ErrorCode.ASSET_NOT_FOUND:
      return 404;
    case ErrorCode.FREE_DIRECT_DISABLED:
    case ErrorCode.FREE_DIRECT_FILE_TOO_LARGE:
    case ErrorCode.TURNSTILE_FAILED:
      return 403;
    case ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED:
      return 429;
    case ErrorCode.UPSTREAM_UNAVAILABLE:
      return 503;
    default:
      return 500;
  }
}

/**
 * POST /api/free-ticket
 * body: { asset_id, fp?, turnstile_token? }
 *
 * 访客免费高速直链签发入口：结合真实 IP、HttpOnly 签名 Cookie、
 * FingerprintJS 浏览器指纹及可选 Cloudflare Turnstile 进行 N 天 M 次滑动窗口配额控制。
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/free-ticket', 'POST', async () => {
    const site = await resolvePrimarySiteForRoute();
    if(site&&!downloadRules(site.id).direct)return NextResponse.json({error:'channel_disabled',message:'本站已关闭此下载渠道'},{status:403})
    if (!site) {
      return new NextResponse('not found', { status: 404, headers: NOINDEX });
    }

    const body = (await request.json().catch(() => null)) as {
      asset_id?: unknown;
      ref?: unknown;
      fp?: unknown;
      turnstile_token?: unknown;
    } | null;
    const assetId = Number(body?.asset_id);
    if (!Number.isInteger(assetId) || assetId <= 0) {
      return NextResponse.json(
        { error: ErrorCode.INVALID_ARGUMENT },
        { status: 400, headers: NOINDEX },
      );
    }

    const ip = clientIp(request);
    const rl = checkRateLimit(
      `free_ticket:${site.id}:${ip}`,
      FREE_TICKET_LIMIT_PER_IP,
      FREE_TICKET_WINDOW_MS,
    );
    if (!rl.allowed) {
      recordRateLimited('web', 'free_ticket');
      const retryAfterSeconds = Math.max(1, Math.ceil(rl.retryAfterMs / 1000));
      return NextResponse.json(
        { error: ErrorCode.RATE_LIMITED, retry_after_seconds: retryAfterSeconds },
        { status: 429, headers: { ...NOINDEX, 'Retry-After': String(retryAfterSeconds) } },
      );
    }

    const config = getFreeDirectConfig();
    if (!config.enabled) {
      return NextResponse.json(
        { error: ErrorCode.FREE_DIRECT_DISABLED },
        { status: 403, headers: NOINDEX },
      );
    }

    const secrets = freeDirectSecrets();
    if (!secrets) {
      return NextResponse.json(
        { error: ErrorCode.UPSTREAM_UNAVAILABLE },
        { status: 503, headers: NOINDEX },
      );
    }

    const fingerprint = sanitizeFingerprint(body?.fp);
    const requestKey = request.headers.get('Idempotency-Key') ?? undefined;
    const replay = replayFreeDirect({ siteId: site.id, assetId, fingerprint, ip,
      ...secrets, requestKey });

    // 可选 Cloudflare Turnstile 人机校验（开启且配置好双 Key 时强制校验）
    if (!replay && config.turnstileEnabled && config.turnstileSiteKey && config.turnstileSecretKey) {
      const token = typeof body?.turnstile_token === 'string' ? body.turnstile_token.trim() : '';
      const passed = await verifyTurnstileToken(config.turnstileSecretKey, token, ip);
      if (!passed) {
        recordFreeDirectEvent({
          siteId: site.id,
          assetId,
          outcome: 'fail',
          errorCode: ErrorCode.TURNSTILE_FAILED,
          request,
        });
        return NextResponse.json(
          { error: ErrorCode.TURNSTILE_FAILED },
          { status: 403, headers: NOINDEX },
        );
      }
    }

    const visitor = resolveVisitorId(request, secrets.identityPepper);
    const result = replay ?? issueFreeDirectForSite({
      projectId: site.projectId,
      siteId: site.id,
      assetId,
      visitorId: visitor.visitorId,
      fingerprint,
      ip,
      config,
      ticketSecret: secrets.ticketSecret,
      identityPepper: secrets.identityPepper,
      requestKey,
      memberId: sameSitePost(request) ? requestMember(request, site.id)?.id : undefined,
      conversionVisitId: conversionAttribution(request, site.id, body?.ref),
    });

    const attachVisitorCookie = (res: NextResponse) => {
      if (visitor.isNew) {
        const maxAgeSeconds = Math.max(config.windowDays, 30) * 86_400;
        res.cookies.set(VISITOR_COOKIE_NAME, visitor.cookieValue, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          path: '/',
          maxAge: maxAgeSeconds,
        });
      }
      return res;
    };

    if (result.kind === 'ok') {
      if (!result.replayed) recordFreeDirectEvent({ siteId: site.id, assetId, outcome: 'success', request });
      return attachVisitorCookie(
        NextResponse.json(
          {
            ticket: result.ticket,
            expires_at: result.expiresAt.toISOString(),
            max_requests: result.maxRequests,
            asset_id: result.assetId,
            remaining: result.remaining,
            limit: result.limit,
            window_days: result.windowDays,
          },
          { headers: NOINDEX },
        ),
      );
    }

    recordFreeDirectEvent({
      siteId: site.id,
      assetId,
      outcome: 'fail',
      errorCode: result.code,
      request,
    });

    return attachVisitorCookie(
      NextResponse.json(
        {
          error: result.code,
          ...(result.remaining !== undefined ? { remaining: result.remaining } : {}),
          ...(result.limit !== undefined ? { limit: result.limit } : {}),
          ...(result.windowDays !== undefined ? { window_days: result.windowDays } : {}),
          ...(result.nextAvailableAt
            ? { next_available_at: result.nextAvailableAt.toISOString() }
            : {}),
          ...(result.maxFileMb !== undefined ? { max_file_mb: result.maxFileMb } : {}),
        },
        { status: statusFor(result.code), headers: NOINDEX },
      ),
    );
  }).catch(error => {
    if (error instanceof TicketReplayConflict) return NextResponse.json({ error: error.message }, { status: 409, headers: NOINDEX });
    throw error;
  });
}
