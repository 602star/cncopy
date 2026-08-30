import { NextResponse } from 'next/server';
import { createDb, eq, projects } from '@cncopy/db';
import { syncProject } from '@cncopy/github-sync';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

type Params = { params: Promise<{ projectId: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * POST /api/sync/{projectId}
 * 手动触发单项目 GitHub Release 元数据同步(复用 github-sync 的单项目逻辑)。
 */
export async function POST(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { projectId } = await params;
  const id = Number(projectId);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  const project = rows[0];
  if (!project) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const result = await syncProject(db, project);

  await writeAudit({
    action: 'project.sync',
    entity_type: 'project',
    entity_id: id,
    after: { result: result.kind, ...(result.kind === 'error' ? { message: result.message } : {}) },
    ip: clientIp(request),
  });

  return NextResponse.json({ result });
}
