import { readPageViewLogs, sites } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db, request }) => {
    const params = new URL(request.url).searchParams;
    const page = Math.max(1, Number(params.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize')) || 20));
    const siteIdRaw = params.get('site_id');
    const siteId =
      siteIdRaw && Number.isInteger(Number(siteIdRaw)) ? Number(siteIdRaw) : null;

    const result = readPageViewLogs(getPool(), {
      page,
      pageSize,
      siteId,
      path: params.get('path') ?? undefined,
      sourceType: params.get('source') ?? undefined,
      device: params.get('device') ?? undefined,
      ip: params.get('ip') ?? undefined,
    });

    const siteRows = db
      .select({ id: sites.id, domain: sites.domain, name_zh: sites.name_zh })
      .from(sites)
      .all();
    const siteMap = new Map(siteRows.map((s) => [s.id, s]));

    return ok({
      ...result,
      logs: result.logs.map((l) => ({
        ...l,
        domain: siteMap.get(l.siteId)?.domain ?? `#${l.siteId}`,
      })),
    });
  },
});
