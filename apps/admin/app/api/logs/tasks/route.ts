import { desc, listJobHeartbeats, syncJobs, projects, eq } from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/logs/tasks — 汇总后台任务心跳状态机（obs_job_heartbeats）与最近同步任务流水（sync_jobs）。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50));

    const [heartbeats, runs] = await Promise.all([
      listJobHeartbeats(db),
      db
        .select({
          id: syncJobs.id,
          project_id: syncJobs.project_id,
          project_key: projects.key,
          trigger: syncJobs.trigger,
          status: syncJobs.status,
          error: syncJobs.error,
          started_at: syncJobs.started_at,
          finished_at: syncJobs.finished_at,
          created_at: syncJobs.created_at,
        })
        .from(syncJobs)
        .leftJoin(projects, eq(syncJobs.project_id, projects.id))
        .orderBy(desc(syncJobs.id))
        .limit(limit),
    ]);

    return ok({
      sampledAt: new Date().toISOString(),
      heartbeats,
      runs: runs.map((r) => ({
        ...r,
        started_at: r.started_at?.toISOString() ?? null,
        finished_at: r.finished_at?.toISOString() ?? null,
        created_at: r.created_at.toISOString(),
        duration_ms:
          r.started_at && r.finished_at
            ? Math.max(0, r.finished_at.getTime() - r.started_at.getTime())
            : null,
      })),
    });
  },
});
