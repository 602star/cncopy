import { readPageViewOverview, sites, type BucketMode } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

function startOfShanghaiDaySec(nowMs: number): number {
  const shanghaiMs = nowMs + SHANGHAI_OFFSET_MS;
  const dayStartShanghaiMs = Math.floor(shanghaiMs / 86_400_000) * 86_400_000;
  return Math.floor((dayStartShanghaiMs - SHANGHAI_OFFSET_MS) / 1000);
}

function resolveRange(params: URLSearchParams): {
  fromSec: number;
  toSec: number;
  prevFromSec: number;
  prevToSec: number;
  bucketMode: BucketMode;
} {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const range = params.get('range') ?? '24h';

  if (range === '1h') {
    return {
      fromSec: nowSec - 3600,
      toSec: nowSec,
      prevFromSec: nowSec - 7200,
      prevToSec: nowSec - 3600,
      bucketMode: '5m',
    };
  }
  if (range === 'today') {
    const start = startOfShanghaiDaySec(nowMs);
    const span = Math.max(60, nowSec - start);
    return {
      fromSec: start,
      toSec: nowSec,
      prevFromSec: start - 86_400,
      prevToSec: start - 86_400 + span,
      bucketMode: 'hour',
    };
  }
  if (range === 'yesterday') {
    const todayStart = startOfShanghaiDaySec(nowMs);
    return {
      fromSec: todayStart - 86_400,
      toSec: todayStart,
      prevFromSec: todayStart - 2 * 86_400,
      prevToSec: todayStart - 86_400,
      bucketMode: 'hour',
    };
  }
  if (range === '7d') {
    const fromSec = nowSec - 7 * 86_400;
    return {
      fromSec,
      toSec: nowSec,
      prevFromSec: fromSec - 7 * 86_400,
      prevToSec: fromSec,
      bucketMode: 'day',
    };
  }
  if (range === '30d') {
    const fromSec = nowSec - 30 * 86_400;
    return {
      fromSec,
      toSec: nowSec,
      prevFromSec: fromSec - 30 * 86_400,
      prevToSec: fromSec,
      bucketMode: 'day',
    };
  }
  if (range === 'custom') {
    const fromRaw = params.get('from');
    const toRaw = params.get('to');
    const fromMs = fromRaw ? Date.parse(fromRaw) : NaN;
    const toMs = toRaw ? Date.parse(toRaw) : NaN;
    if (Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs) {
      const fromSec = Math.floor(fromMs / 1000);
      const toSec = Math.floor(toMs / 1000);
      const span = toSec - fromSec;
      const bucketMode: BucketMode =
        span <= 2 * 3600 ? '5m' : span <= 48 * 3600 ? 'hour' : 'day';
      return {
        fromSec,
        toSec,
        prevFromSec: fromSec - span,
        prevToSec: fromSec,
        bucketMode,
      };
    }
  }

  // default 24h
  const fromSec = nowSec - 86_400;
  return {
    fromSec,
    toSec: nowSec,
    prevFromSec: fromSec - 86_400,
    prevToSec: fromSec,
    bucketMode: 'hour',
  };
}

export const GET = defineApi({
  handler: async ({ db, request }) => {
    const params = new URL(request.url).searchParams;
    const siteIdRaw = params.get('site_id');
    let siteId: number | null = null;
    if (siteIdRaw !== null && siteIdRaw !== '') {
      const n = Number(siteIdRaw);
      if (!Number.isInteger(n) || n <= 0) {
        return err('validation_failed', 400, { message: '无效的 site_id' });
      }
      siteId = n;
    }

    const range = resolveRange(params);
    const overview = readPageViewOverview(getPool(), { ...range, siteId });

    const siteRows = db
      .select({ id: sites.id, domain: sites.domain, name_zh: sites.name_zh })
      .from(sites)
      .all();
    const siteMap = new Map(siteRows.map((s) => [s.id, s]));

    return ok({
      ...overview,
      siteRanking: overview.siteRanking.map((r) => {
        const s = siteMap.get(r.siteId);
        return {
          ...r,
          domain: s?.domain ?? `#${r.siteId}`,
          nameZh: s?.name_zh ?? null,
        };
      }),
    });
  },
});
