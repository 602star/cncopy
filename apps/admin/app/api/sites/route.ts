import { NextResponse } from 'next/server';
import { eq } from '@cncopy/db';
import { createDb, projects, sites } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { siteCreateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const url = new URL(request.url);
  const projectIdRaw = url.searchParams.get('project_id');

  let projectId: number | null = null;
  if (projectIdRaw !== null && projectIdRaw !== '') {
    const n = Number(projectIdRaw);
    if (Number.isInteger(n)) projectId = n;
  }

  const base = db.select().from(sites);
  const list =
    projectId === null
      ? await base.orderBy(sites.id)
      : await base.where(eq(sites.project_id, projectId)).orderBy(sites.id);
  return NextResponse.json({ sites: list });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = siteCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());

  const project = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, d.project_id))
    .limit(1);
  if (!project[0]) {
    return NextResponse.json({ error: 'project_not_found' }, { status: 404 });
  }

  const inserted = await db
    .insert(sites)
    .values({
      project_id: d.project_id,
      domain: d.domain,
      slug: d.slug ?? null,
      www_domain: d.www_domain ?? null,
      download_domain: d.download_domain ?? null,
      name_zh: d.name_zh ?? null,
      brand_name: d.brand_name ?? null,
      locale: d.locale,
      logo_url: d.logo_url ?? null,
      theme_json: d.theme_json,
      seo_json: d.seo_json,
    })
    .returning();

  const row = inserted[0];
  if (!row) return NextResponse.json({ error: 'insert_failed' }, { status: 500 });

  await writeAudit({
    action: 'site.create',
    entity_type: 'site',
    entity_id: row.id,
    after: row as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json(row, { status: 201 });
}
