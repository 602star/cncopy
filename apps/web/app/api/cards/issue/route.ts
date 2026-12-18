import { readBoundedBody } from '@/lib/bounded-body';
import { createDb } from '@cncopy/db';
import { issueCard, verifyCardRequest } from '@cncopy/services';
import { resolveAppSecret } from '@cncopy/shared/app-secret';
import { getPool } from '@/lib/db';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';

export const runtime = 'nodejs';

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}

export async function POST(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  const secret = resolveAppSecret('card-derivation');
  const signing = resolveAppSecret('card-signing');
  const pepper = resolveAppSecret('redeem');
  if (
    !site ||
    !secret ||
    secret.length < 32 ||
    !signing ||
    signing.length < 32 ||
    secret === signing ||
    !pepper
  )
    return reply({ error: 'unavailable' }, 503);
  if (!checkRateLimit('cards:' + site.id + ':' + clientIp(request), 120, 60000).allowed)
    return reply({ error: 'rate_limited' }, 429);
  const body = await readBoundedBody(request, 4096);
  if (body === null) return reply({ error: 'too_large' }, 413);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return reply({ error: 'bad_request' }, 400);
  }
  const batchId = payload?.batch_id,
    orderId = payload?.order_id;
  if (
    !Number.isSafeInteger(batchId) ||
    batchId < 1 ||
    typeof orderId !== 'string' ||
    !/^[\w.:-]{1,128}$/.test(orderId)
  )
    return reply({ error: 'bad_request' }, 400);
  const key = request.headers.get('idempotency-key') ?? '';
  if (
    !verifyCardRequest({
      secret: signing,
      siteId: site.id,
      batchId,
      key,
      body,
      signature: request.headers.get('x-signature') ?? '',
      timestamp: request.headers.get('x-timestamp') ?? '',
    })
  )
    return reply({ error: 'unauthorized' }, 401);
  const result = issueCard(createDb(getPool()), {
    siteId: site.id,
    batchId,
    orderId,
    key,
    secret,
    pepper,
  });
  return reply(result, result.error === 'key_mismatch' ? 503 : result.error ? 409 : 200);
}
