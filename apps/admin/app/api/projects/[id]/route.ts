import { NextResponse } from 'next/server';
import { eq } from '@cncopy/db';
import { createDb, projects } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { projectUpdateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isInteger(projectId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }
  const db = createDb(getPool());
  const rows = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  const row = rows[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return NextResponse.json(row);
}

export async function PATCH(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const projectId = Number(id);
  if (!Number.isInteger(projectId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = projectUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const db = createDb(getPool());
  const existing = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  const before = existing[0];
  if (!before) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const d = parsed.data;
  await db
    .update(projects)
    .set({
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.key !== undefined ? { key: d.key } : {}),
      ...(d.official_url !== undefined ? { official_url: d.official_url ?? null } : {}),
      ...(d.github_owner !== undefined ? { github_owner: d.github_owner ?? null } : {}),
      ...(d.github_repo !== undefined ? { github_repo: d.github_repo ?? null } : {}),
      ...(d.github_visibility !== undefined ? { github_visibility: d.github_visibility } : {}),
      ...(d.source_auth_mode !== undefined ? { source_auth_mode: d.source_auth_mode } : {}),
      ...(d.license_name !== undefined ? { license_name: d.license_name ?? null } : {}),
      ...(d.authorization_expires_at !== undefined ? { authorization_expires_at: d.authorization_expires_at ? new Date(d.authorization_expires_at) : null } : {}),
      ...(d.authorization_note !== undefined ? { authorization_note: d.authorization_note ?? null } : {}),
      ...(d.status !== undefined ? { status: d.status } : {}),
      updated_at: new Date(),
    })
    .where(eq(projects.id, projectId));

  const updated = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  const after = updated[0];
  if (!after) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'project.update',
    entity_type: 'project',
    entity_id: projectId,
    before: before as unknown as Record<string, unknown>,
    after: after as unknown as Record<string, unknown>,
    ip: clientIp(request),
  });

  return NextResponse.json(after);
}
