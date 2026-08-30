import { NextResponse } from 'next/server';
import { and, eq, ne } from '@cncopy/db';
import { createDb, siteHosts } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { hostUpdateSchema, zodIssues } from '@/lib/validation';
import { HostType } from '@cncopy/shared';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

async function hasOtherCanonicalPrimary(
  db: ReturnType<typeof createDb>,
  siteId: number,
  excludeId: number,
): Promise<boolean> {
  const rows = await db
    .select({ id: siteHosts.id })
    .from(siteHosts)
    .where(
      and(
        eq(siteHosts.site_id, siteId),
        eq(siteHosts.host_type, HostType.PRIMARY),
        eq(siteHosts.is_canonical, true),
        eq(siteHosts.enabled, true),
        ne(siteHosts.id, excludeId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const { id } = await params;
  const hostId = Number(id);
  if (!Number.isInteger(hostId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }
  const db = createDb(getPool());
  const rows = await db.select().from(siteHosts).where(eq(siteHosts.id, hostId)).limit(1);
  const row = rows[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(row);
}

export async function PATCH(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const hostId = Number(id);
  if (!Number.isInteger(hostId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = hostUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const db = createDb(getPool());
  const existing = await db.select().from(siteHosts).where(eq(siteHosts.id, hostId)).limit(1);
  const before = existing[0];
  if (!before) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const d = parsed.data;

  const effectiveType = d.host_type ?? before.host_type;
  const effectiveCanonical = d.is_canonical ?? before.is_canonical;
  const effectiveEnabled = d.enabled ?? before.enabled;
  if (effectiveType === HostType.PRIMARY && effectiveCanonical && effectiveEnabled) {
    if (await hasOtherCanonicalPrimary(db, before.site_id, hostId)) {
      return NextResponse.json(
        { error: 'canonical_primary_exists', message: '该站点已存在另一个 enabled canonical PRIMARY Host' },
        { status: 409 },
      );
    }
  }

  await db
    .update(siteHosts)
    .set({
      ...(d.hostname !== undefined ? { hostname: d.hostname } : {}),
      ...(d.host_type !== undefined ? { host_type: d.host_type } : {}),
      ...(d.is_canonical !== undefined ? { is_canonical: d.is_canonical } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
    })
    .where(eq(siteHosts.id, hostId));

  const updated = await db.select().from(siteHosts).where(eq(siteHosts.id, hostId)).limit(1);
  const after = updated[0];
  if (!after) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'host.update',
    entity_type: 'host',
    entity_id: hostId,
    before: before as unknown as Record<string, unknown>,
    after: after as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json(after);
}

export async function DELETE(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const hostId = Number(id);
  if (!Number.isInteger(hostId) || hostId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const existing = await db.select().from(siteHosts).where(eq(siteHosts.id, hostId)).limit(1);
  const before = existing[0];
  if (!before) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  // 校验 canonical 不孤悬:若删除的是站点唯一 enabled canonical PRIMARY,拒绝删除。
  if (
    before.host_type === HostType.PRIMARY &&
    before.is_canonical &&
    before.enabled
  ) {
    if (!(await hasOtherCanonicalPrimary(db, before.site_id, hostId))) {
      return NextResponse.json(
        {
          error: 'canonical_primary_required',
          message: '该域名是站点唯一的主域名,不可删除(请先添加或指定另一个主域名)',
        },
        { status: 409 },
      );
    }
  }

  await db.delete(siteHosts).where(eq(siteHosts.id, hostId));

  await writeAudit({
    action: 'host.delete',
    entity_type: 'host',
    entity_id: hostId,
    before: before as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}
