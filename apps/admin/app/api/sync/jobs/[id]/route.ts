import { desc, eq, syncJobs } from '@cncopy/db';
import { defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/sync/jobs/{id} — 查询单个同步任务状态（前端手动同步后轮询终态）。
 */
export const GET = defineIdApi({
  positive: true,
  handler: async ({ db }, id) => {
    const rows = await db
      .select({
        id: syncJobs.id,
        project_id: syncJobs.project_id,
        trigger: syncJobs.trigger,
        status: syncJobs.status,
        started_at: syncJobs.started_at,
        finished_at: syncJobs.finished_at,
        result: syncJobs.result,
        error: syncJobs.error,
        created_at: syncJobs.created_at,
      })
      .from(syncJobs)
      .where(eq(syncJobs.id, id))
      .limit(1);
    const row = rows[0];
    if (!row) return notFound();
    return ok(row);
  },
});
