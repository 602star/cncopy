import { NextResponse } from 'next/server';
import { and, eq, ne } from '@cncopy/db';
import { createDb, sites, siteHosts } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { hostCreateSchema, zodIssues } from '@/lib/validation';
import { HostType } from '@cncopy/shared';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

async function hasOtherCanonicalPrimary(
  db: ReturnType<typeof createDb>,
  siteId: number,
  excludeId?: number,
): Promise<boolean> {
  const conds = [
    eq(siteHosts.site_id, siteId),
    eq(siteHosts.host_type, HostType.PRIMARY),
    eq(siteHosts.is_canonical, true),
    eq(siteHosts.enabled, true),
  ];
  if (excludeId !== undefined) conds.push(ne(siteHosts.id, excludeId));
  const rows = await db
    .select({ id: siteHosts.id })
    .from(siteHosts)
    .where(and(...conds))
    .limit(1);
  return rows.length > 0;
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const url = new URL(request.url);
  const siteIdRaw = url.searchParams.get('site_id');

  let siteId: number | null = null;
  if (siteIdRaw !== null && siteIdRaw !== '') {
    const n = Number(siteIdRaw);
    if (Number.isInteger(n)) siteId = n;
  }

  const base = db.select().from(siteHosts);
  const list =
    siteId === null
      ? await base.orderBy(siteHosts.id)
      : await base.where(eq(siteHosts.site_id, siteId)).orderBy(siteHosts.id);
  return NextResponse.json({ hosts: list });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = hostCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());

  const site = await db.select({ id: sites.id }).from(sites).where(eq(sites.id, d.site_id)).limit(1);
  if (!site[0]) {
    return NextResponse.json({ error: 'site_not_found' }, { status: 404 });
  }

  if (d.host_type === HostType.PRIMARY && d.is_canonical && d.enabled) {
    if (await hasOtherCanonicalPrimary(db, d.site_id)) {
      return NextResponse.json(
        { error: 'canonical_primary_exists', message: '该站点已存在 enabled canonical PRIMARY Host' },
        { status: 409 },
      );
    }
  }

  const inserted = await db
    .insert(siteHosts)
    .values({
      site_id: d.site_id,
      hostname: d.hostname,
      host_type: d.host_type,
      is_canonical: d.is_canonical,
      enabled: d.enabled,
    })
    .returning();

  const row = inserted[0];
  if (!row) return NextResponse.json({ error: 'insert_failed' }, { status: 500 });

  await writeAudit({
    action: 'host.create',
    entity_type: 'host',
    entity_id: row.id,
    after: row as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json(row, { status: 201 });
}
