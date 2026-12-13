import { eq, projects } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { badRequest, defineParamApi, err, notFound, ok } from '@/lib/api';
import { enqueueSyncJob, runSyncJob } from '@/lib/sync-runner';

export const runtime = 'nodejs';

/**
 * POST /api/sync/{projectId}
 * 手动触发单项目 GitHub Release 元数据同步（异步化）。
 *
 * 立即入队一条 sync_jobs 并返回 job_id，后台 fire-and-forget 执行 syncProject；
 * 前端轮询 GET /api/sync/jobs/{id} 获取终态，避免 HTTP 请求长时间阻塞。
 */
export const POST = defineParamApi<{ projectId: string }>({
  handler: async ({ db, ip }, { projectId }) => {
    const id = Number(projectId);
    if (!Number.isInteger(id) || id <= 0) return badRequest('invalid_id');

    const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    const project = rows[0];
    if (!project) return notFound();
    if (!project.github_owner || !project.github_repo) {
      return err('not_configured', 400, { message: '项目未配置 GitHub 仓库' });
    }

    const jobId = await enqueueSyncJob(id, 'manual');
    // 后台执行（秒级开始，不阻塞请求）。
    void runSyncJob(jobId);

    await writeAudit({
      action: 'project.sync',
      entity_type: 'project',
      entity_id: id,
      after: { job_id: jobId, trigger: 'manual' },
      ip,
    });

    return ok({ job_id: jobId });
  },
});
