import { NextResponse } from 'next/server';
import { createDb, inArray, sites } from '@cncopy/db';
import { SiteStatus } from '@cncopy/shared';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** POST /api/sites/batch-status — 批量启用/停用站点。body: { ids: number[], status: 'ACTIVE' | 'DISABLED' } */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = (await request.json().catch(() => null)) as { ids?: unknown; status?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter((v): v is number => Number.isInteger(v) && (v as number) > 0)
    : [];
  const status = body?.status;

  if (ids.length === 0) {
    return NextResponse.json({ error: 'validation_failed', message: 'ids 必须为非空数组' }, { status: 400 });
  }
  if (status !== SiteStatus.ACTIVE && status !== SiteStatus.DISABLED) {
    return NextResponse.json({ error: 'validation_failed', message: 'status 必须为 ACTIVE 或 DISABLED' }, { status: 400 });
  }
  if (ids.length > 200) {
    return NextResponse.json({ error: 'validation_failed', message: '单次最多批量操作 200 个站点' }, { status: 400 });
  }

  const db = createDb(getPool());
  const updated = await db
    .update(sites)
    .set({ status })
    .where(inArray(sites.id, ids))
    .returning({ id: sites.id, domain: sites.domain, status: sites.status });

  await writeAudit({
    action: 'site.batch_status',
    entity_type: 'site',
    after: { ids, status, count: updated.length },
    ip: clientIp(request),
  });

  return NextResponse.json({ updated: updated.length, ids: updated.map((r) => r.id) });
}
