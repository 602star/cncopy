import { inArray, projects } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';
import { enqueueSyncJob, runSyncJobsSequentially } from '@/lib/sync-runner';

export const runtime = 'nodejs';

/** POST /api/sync/batch — 批量触发多个项目的 GitHub Release 元数据同步（异步化）。body: { project_ids: number[] } */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as { project_ids?: unknown } | null;
    const ids = Array.isArray(body?.project_ids)
      ? body.project_ids.filter((v): v is number => Number.isInteger(v) && (v as number) > 0)
      : [];

    if (ids.length === 0) {
      return err('validation_failed', 400, { message: 'project_ids 必须为非空数组' });
    }
    if (ids.length > 50) {
      return err('validation_failed', 400, { message: '单次最多批量同步 50 个项目' });
    }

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
      ip,
    });

    return ok({
      job_ids: jobIds,
      total: rows.length,
      skipped_unconfigured: rows.length - configured.length,
    });
  },
});
