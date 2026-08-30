import { NextResponse } from 'next/server';
import { createDb, projects } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { projectCreateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const list = await db.select().from(projects).orderBy(projects.id);
  return NextResponse.json({ projects: list });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = projectCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const inserted = await db
    .insert(projects)
    .values({
      key: d.key,
      name: d.name,
      official_url: d.official_url ?? null,
      github_owner: d.github_owner ?? null,
      github_repo: d.github_repo ?? null,
      github_visibility: d.github_visibility,
      source_auth_mode: d.source_auth_mode,
      license_name: d.license_name ?? null,
      authorization_expires_at: d.authorization_expires_at ? new Date(d.authorization_expires_at) : null,
      authorization_note: d.authorization_note ?? null,
    })
    .returning();

  const row = inserted[0];
  if (!row) {
    return NextResponse.json({ error: 'insert_failed' }, { status: 500 });
  }

  await writeAudit({
    action: 'project.create',
    entity_type: 'project',
    entity_id: row.id,
    after: row as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json(row, { status: 201 });
}
