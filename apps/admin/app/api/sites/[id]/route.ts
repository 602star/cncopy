import { NextResponse } from 'next/server';
import { eq } from '@cncopy/db';
import { createDb, sites } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { siteUpdateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }
  const db = createDb(getPool());
  const rows = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  const row = rows[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(row);
}

export async function PATCH(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = siteUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const db = createDb(getPool());
  const existing = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  const before = existing[0];
  if (!before) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const d = parsed.data;
  await db
    .update(sites)
    .set({
      ...(d.domain !== undefined ? { domain: d.domain } : {}),
      ...(d.www_domain !== undefined ? { www_domain: d.www_domain ?? null } : {}),
      ...(d.download_domain !== undefined ? { download_domain: d.download_domain ?? null } : {}),
      ...(d.name_zh !== undefined ? { name_zh: d.name_zh ?? null } : {}),
      ...(d.brand_name !== undefined ? { brand_name: d.brand_name ?? null } : {}),
      ...(d.locale !== undefined ? { locale: d.locale } : {}),
      ...(d.logo_url !== undefined ? { logo_url: d.logo_url ?? null } : {}),
      ...(d.theme_json !== undefined ? { theme_json: d.theme_json } : {}),
      ...(d.seo_json !== undefined ? { seo_json: d.seo_json } : {}),
      ...(d.analytics_json !== undefined ? { analytics_json: d.analytics_json } : {}),
      ...(d.status !== undefined ? { status: d.status } : {}),
      updated_at: new Date(),
    })
    .where(eq(sites.id, siteId));

  const updated = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  const after = updated[0];
  if (!after) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'site.update',
    entity_type: 'site',
    entity_id: siteId,
    before: before as unknown as Record<string, unknown>,
    after: after as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json(after);
}
