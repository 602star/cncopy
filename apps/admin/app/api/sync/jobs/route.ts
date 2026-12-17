import { auditLogs, desc, eq, inArray, syncJobs } from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

const jobSelection = {
  id: syncJobs.id,
  project_id: syncJobs.project_id,
  trigger: syncJobs.trigger,
  status: syncJobs.status,
  started_at: syncJobs.started_at,
  finished_at: syncJobs.finished_at,
  result: syncJobs.result,
  error: syncJobs.error,
  created_at: syncJobs.created_at,
};

/**
 * GET /api/sync/jobs — 查询同步任务列表。
 * 参数：ids（逗号分隔，可选，批量同步轮询用）/ project_id（可选）/ limit（默认 20）。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const idsRaw = url.searchParams.get('ids');
    const projectIdRaw = url.searchParams.get('project_id');
    const limitRaw = url.searchParams.get('limit');

    const limit = Math.min(200, Math.max(1, Number(limitRaw) || 20));

    if (url.searchParams.get('batches') === 'recent') {
      const batches = db
        .select({ id: auditLogs.id, at: auditLogs.created_at, after: auditLogs.after })
        .from(auditLogs)
        .where(eq(auditLogs.action, 'project.sync_batch'))
        .orderBy(desc(auditLogs.id))
        .limit(5)
        .all();
      return ok({
        batches: batches.map((b) => {
          const ids = b.after?.job_ids;
          const states = Array.isArray(ids)
            ? db
                .select({ status: syncJobs.status })
                .from(syncJobs)
                .where(inArray(syncJobs.id, ids.filter(Number.isInteger).slice(0, 500)))
                .all()
            : [];
          const count = (status: string) => states.filter((row) => row.status === status).length;
          return {
            id: b.id,
            at: b.at,
            pending: count('pending'),
            running: count('running'),
            ok: count('ok'),
            unchanged: count('not_modified'),
            error: count('error'),
            skipped: Number(b.after?.skipped_unconfigured ?? 0),
            expired: Array.isArray(ids) ? ids.length - states.length : 0,
          };
        }),
      });
    }

    if (idsRaw) {
      const ids = idsRaw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (ids.length === 0) return ok({ jobs: [] });
      const jobs = await db
        .select(jobSelection)
        .from(syncJobs)
        .where(inArray(syncJobs.id, ids))
        .orderBy(desc(syncJobs.id))
        .limit(ids.length);
      return ok({ jobs });
    }

    if (projectIdRaw) {
      const projectId = Number(projectIdRaw);
      if (Number.isInteger(projectId) && projectId > 0) {
        const jobs = await db
          .select(jobSelection)
          .from(syncJobs)
          .where(eq(syncJobs.project_id, projectId))
          .orderBy(desc(syncJobs.id))
          .limit(limit);
        return ok({ jobs });
      }
    }

    const jobs = await db
      .select(jobSelection)
      .from(syncJobs)
      .orderBy(desc(syncJobs.id))
      .limit(limit);
    return ok({ jobs });
  },
});
