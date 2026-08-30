import { NextResponse } from 'next/server';
import { createDb, inArray, projects } from '@cncopy/db';
import { syncProject } from '@cncopy/github-sync';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** POST /api/sync/batch — 批量触发多个项目的 GitHub Release 元数据同步。body: { project_ids: number[] } */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = (await request.json().catch(() => null)) as { project_ids?: unknown } | null;
  const ids = Array.isArray(body?.project_ids)
    ? body.project_ids.filter((v): v is number => Number.isInteger(v) && (v as number) > 0)
    : [];

  if (ids.length === 0) {
    return NextResponse.json({ error: 'validation_failed', message: 'project_ids 必须为非空数组' }, { status: 400 });
  }
  if (ids.length > 50) {
    return NextResponse.json({ error: 'validation_failed', message: '单次最多批量同步 50 个项目' }, { status: 400 });
  }

  const db = createDb(getPool());
  const rows = await db.select().from(projects).where(inArray(projects.id, ids));

  // 顺序同步,避免并发触发上游限流;单个失败不阻断其余项目。
  const results: { id: number; key: string; kind: string; message?: string }[] = [];
  for (const project of rows) {
    try {
      const r = await syncProject(db, project);
      results.push({
        id: project.id,
        key: project.key,
        kind: r.kind,
        ...(r.kind === 'error' ? { message: r.message } : {}),
      });
    } catch (err) {
      results.push({
        id: project.id,
        key: project.key,
        kind: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await writeAudit({
    action: 'project.sync_batch',
    entity_type: 'project',
    after: { ids, count: results.length },
    ip: clientIp(request),
  });

  return NextResponse.json({ results });
}
