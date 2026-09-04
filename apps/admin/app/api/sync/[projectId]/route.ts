import { NextResponse } from 'next/server';
import { createDb, eq, projects } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { enqueueSyncJob, runSyncJob } from '@/lib/sync-runner';

export const runtime = 'nodejs';

type Params = { params: Promise<{ projectId: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * POST /api/sync/{projectId}
 * 手动触发单项目 GitHub Release 元数据同步（异步化）。
 *
 * 立即入队一条 sync_jobs 并返回 job_id，后台 fire-and-forget 执行 syncProject；
 * 前端轮询 GET /api/sync/jobs/{id} 获取终态，避免 HTTP 请求长时间阻塞。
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
  if (!project.github_owner || !project.github_repo) {
    return NextResponse.json({ error: 'not_configured', message: '项目未配置 GitHub 仓库' }, { status: 400 });
  }

  const jobId = await enqueueSyncJob(id, 'manual');
  // 后台执行（秒级开始，不阻塞请求）。
  void runSyncJob(jobId);

  await writeAudit({
    action: 'project.sync',
    entity_type: 'project',
    entity_id: id,
    after: { job_id: jobId, trigger: 'manual' },
    ip: clientIp(request),
  });

  return NextResponse.json({ job_id: jobId });
}
