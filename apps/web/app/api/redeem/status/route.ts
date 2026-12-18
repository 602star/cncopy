import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import { inspectRedeemCode } from '@cncopy/services';
import { normalizeCode } from '@cncopy/shared';
import { resolveAppSecret } from '@cncopy/shared/app-secret';
import { getPool } from '@/lib/db';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { withHttpObserve } from '@/lib/observe';
import { recordRateLimited } from '@cncopy/observability';

export const runtime = 'nodejs';

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
const INSPECT_LIMIT_PER_IP = 30;
const INSPECT_WINDOW_MS = 60_000;

function readPepper(): string {
  const v = resolveAppSecret('redeem')?.trim();
  if (v) return v;
  if (process.env.NODE_ENV !== 'production') return 'dev-redeem-code-pepper';
  throw new Error('REDEEM_CODE_PEPPER (or APP_SECRET) is required in production');
}

/**
 * POST /api/redeem/status — 兑换码自助查余量与有效期（只读，不消耗使用次数）。
 */
export async function POST(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/redeem/status', 'POST', async () => {
    const site = await resolvePrimarySiteForRoute();
    if (!site) {
      return NextResponse.json({ error: 'site_not_found' }, { status: 404, headers: NOINDEX });
    }

    const ip = clientIp(request);
    const rl = checkRateLimit(`redeem-status:${site.id}:${ip}`, INSPECT_LIMIT_PER_IP, INSPECT_WINDOW_MS);
    if (!rl.allowed) {
      recordRateLimited('web', 'redeem_status');
      return NextResponse.json(
        { error: 'rate_limited', retry_after_ms: rl.retryAfterMs },
        {
          status: 429,
          headers: { ...NOINDEX, 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
        },
      );
    }

    const body = (await request.json().catch(() => null)) as { code?: unknown; asset_id?: number } | null;
    if (body?.asset_id !== undefined && (!Number.isSafeInteger(body.asset_id) || body.asset_id <= 0)) {
      return NextResponse.json({ error: 'invalid_asset' }, { status: 400, headers: NOINDEX });
    }
    const rawCode = typeof body?.code === 'string' ? body.code : '';
    const normalized = normalizeCode(rawCode);
    if (!normalized || normalized.length < 4 || normalized.length > 64) {
      return NextResponse.json({ error: 'invalid_code' }, { status: 400, headers: NOINDEX });
    }

    const db = createDb(getPool());
    const outcome = inspectRedeemCode({
      db,
      siteId: site.id,
      assetId: body?.asset_id,
      normalizedCode: normalized,
      codePepper: readPepper(),
    });

    if (outcome.kind === 'not_found') {
      return NextResponse.json({ error: 'code_not_found' }, { status: 404, headers: NOINDEX });
    }

    return NextResponse.json(
      {
        code_prefix: outcome.codePrefix,
        applicable: outcome.applicable,
        enabled: outcome.enabled,
        in_window: outcome.inWindow,
        valid_from: outcome.validFrom?.toISOString() ?? null,
        expires_at: outcome.expiresAt?.toISOString() ?? null,
        used_count: outcome.usedCount,
        max_uses: outcome.maxUses,
        remaining_uses: outcome.remainingUses,
        scope_type: outcome.scopeType,
      },
      { headers: NOINDEX },
    );
  });
}
