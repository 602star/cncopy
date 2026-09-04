import { NextResponse } from 'next/server';
import { createDb, inArray, projects } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { enqueueSyncJob, runSyncJobsSequentially } from '@/lib/sync-runner';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** POST /api/sync/batch — 批量触发多个项目的 GitHub Release 元数据同步（异步化）。body: { project_ids: number[] } */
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
  const configured = rows.filter((p) => p.github_owner && p.github_repo);

  // 入队所有已配置仓库的项目，后台串行执行（避免并发触发上游限流）。
  const jobIds: number[] = [];
  for (const project of configured) {
    jobIds.push(await enqueueSyncJob(project.id, 'manual'));
  }
  void runSyncJobsSequentially(jobIds);

  await writeAudit({
    action: 'project.sync_batch',
    entity_type: 'project',
    after: { ids, job_ids: jobIds, skipped_unconfigured: rows.length - configured.length },
    ip: clientIp(request),
  });

  return NextResponse.json({
    job_ids: jobIds,
    total: rows.length,
    skipped_unconfigured: rows.length - configured.length,
  });
}
