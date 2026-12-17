import { readBoundedBody } from '@/lib/bounded-body';
import { createDb, downloadFeedback as feedback, sql } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { clientIp } from '@/lib/client-ip';
import { getPanDistributionsForProject } from '@/lib/distributions';
import { reasons, codeRequest } from '@/lib/feedback';
import { getFreeDirectConfig, verifyTurnstileToken } from '@/lib/free-direct';
import { checkRateLimit } from '@/lib/rate-limit';
import { getPublicReleaseByTag } from '@/lib/releases';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';

export async function POST(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return new Response(null, { status: 404 });
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return new Response(null, { status: 415 });
  const ip = clientIp(request);
  const limit = checkRateLimit('feedback:' + site.id + ':' + ip, 5, 60000);
  if (!limit.allowed)
    return new Response(null, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.retryAfterMs / 1000)) },
    });
  const body = await readBoundedBody(request, 8192);
  if (body === null) return new Response(null, { status: 413 });
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!reasons.includes(data?.reason)) return new Response(null, { status: 400 });
  if (data.reason === codeRequest && (data.pan !== undefined || !Number.isSafeInteger(data.asset)))
    return new Response(null, { status: 400 });
  const config = getFreeDirectConfig();
  if (config.turnstileEnabled && config.turnstileSiteKey && config.turnstileSecretKey) {
    if (
      typeof data.token !== 'string' ||
      data.token.length > 2048 ||
      !(await verifyTurnstileToken(config.turnstileSecretKey, data.token, ip))
    )
      return new Response(null, { status: 403 });
  }
  let target = '下载页';
  if (data.pan !== undefined) {
    const pan = (await getPanDistributionsForProject(site.projectId)).find(
      (p) => p.id === data.pan,
    );
    if (!pan) return new Response(null, { status: 404 });
    target = '网盘 #' + pan.id + ' · ' + pan.provider;
  } else if (data.tag !== undefined || data.asset !== undefined) {
    if (typeof data.tag !== 'string' || data.tag.length > 256)
      return new Response(null, { status: 400 });
    const release = await getPublicReleaseByTag(site.projectId, data.tag);
    if (!release) return new Response(null, { status: 404 });
    target = '版本 ' + release.release.tag;
    if (data.asset !== undefined) {
      const asset = release.assets.find((a) => a.id === data.asset);
      if (!asset) return new Response(null, { status: 404 });
      target += ' · #' + asset.id + ' ' + asset.name;
    }
  }
  const now = new Date();
  createDb(getPool())
    .insert(feedback)
    .values({ site_id: site.id, reason: data.reason, target, updated_at: now })
    .onConflictDoUpdate({
      target: [feedback.site_id, feedback.target, feedback.reason],
      set: { reports: sql`${feedback.reports} + 1`, updated_at: now, resolved_at: null },
    })
    .run();
  return new Response(null, { status: 204 });
}
