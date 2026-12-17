import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  lte,
  or,
  sql,
  projects,
  projectPolicy,
  syncJobs,
  recordJobStart,
  recordJobFinish,
  writeSystemLog,
  type Db,
} from '@cncopy/db';
import { drainIndexSubmissions } from '@cncopy/seo-submit';
import { syncProject, credentialPaused } from './sync';

const active = inArray(syncJobs.status, ['pending', 'running']);
const leaseMs = 120_000;
const expired = () =>
  and(
    eq(syncJobs.status, 'running'),
    sql`coalesce(lease_until, started_at + 1800, created_at + 1800) <= unixepoch()`,
  );

export function enqueue(db: Db, projectId: number, trigger: 'manual' | 'auto') {
  return db.transaction(
    (tx) => {
      const existing = tx
        .select()
        .from(syncJobs)
        .where(and(eq(syncJobs.project_id, projectId), active))
        .get();
      if (existing) {
        if (existing.status === 'pending') return existing.id;
        if (
          !tx
            .update(syncJobs)
            .set({ status: 'error', finished_at: new Date(), error: 'stale running job reset' })
            .where(and(eq(syncJobs.id, existing.id), expired()))
            .run().changes
        )
          return existing.id;
      }
      return tx
        .insert(syncJobs)
        .values({ project_id: projectId, trigger })
        .returning({ id: syncJobs.id })
        .get().id;
    },
    { behavior: 'immediate' },
  );
}

export async function runJob(db: Db, id: number) {
  // 暂停中的同凭据项目保持 pending，避免每次扫描写两次任务状态。
  const candidate = db
    .select({ project: projects })
    .from(syncJobs)
    .innerJoin(projects, eq(projects.id, syncJobs.project_id))
    .where(and(eq(syncJobs.id, id), eq(syncJobs.status, 'pending')))
    .get();
  if (candidate && credentialPaused(db, candidate.project)) return;
  const running = and(eq(syncJobs.id, id), eq(syncJobs.status, 'running'));
  const lease = () => new Date(Date.now() + leaseMs);
  const job = db
    .update(syncJobs)
    .set({ status: 'running', started_at: new Date(), lease_until: lease() })
    .where(and(eq(syncJobs.id, id), eq(syncJobs.status, 'pending')))
    .returning()
    .get();
  if (!job) return;
  const owns = () => !!db.select({ id: syncJobs.id }).from(syncJobs).where(running).get();
  const timer = setInterval(() => {
    try {
      db.update(syncJobs).set({ lease_until: lease() }).where(running).run();
    } catch {
      /* 下次续租前再核对所有权 */
    }
  }, 30000);
  timer.unref();
  try {
    const p = candidate?.project;
    if (!p || (job.trigger === 'auto' && p.status !== 'ACTIVE'))
      throw new Error('project missing or inactive');
    const result = await syncProject(db, p, owns);
    const error = result.kind === 'error' ? result.message : null;
    const done = db
      .update(syncJobs)
      .set({ status: result.kind, finished_at: new Date(), lease_until: null, result, error })
      .where(running)
      .run();
    if (
      done.changes &&
      (error ||
        (result.kind === 'ok' && (result.writes || result.removed || result.suspectedRemoved)))
    ) {
      await writeSystemLog(db, {
        service: 'github-sync',
        level: error ? 'error' : 'info',
        message: job.trigger + ' sync ' + result.kind + ': ' + p.key,
        context: { project_id: p.id, trigger: job.trigger, ...result },
      });
    }
  } catch (err) {
    db.update(syncJobs)
      .set({ status: 'error', finished_at: new Date(), lease_until: null, error: String(err) })
      .where(running)
      .run();
  } finally {
    clearInterval(timer);
  }
}

// 自动扫描与手动提交共享同一队列。并发进程只能有一个领取到指定任务。
export async function scanAndDrain(db: Db, intervalSec = 900) {
  const start = Date.now();
  await recordJobStart(db, 'github-sync', {
    expectedIntervalSec: intervalSec,
    maxRuntimeSec: 1800,
  });
  try {
    const pending = db.transaction(
      (tx) => {
        for (const row of tx
          .select({ id: syncJobs.project_id, trigger: syncJobs.trigger })
          .from(syncJobs)
          .where(expired())
          .all()) {
          enqueue(tx, row.id, row.trigger);
        }
        const due = tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.status, 'ACTIVE'),
              sql`github_owner <> '' and github_repo <> ''`,
              or(isNull(projects.next_sync_at), lte(projects.next_sync_at, new Date())),
            ),
          )
          .orderBy(asc(projects.next_sync_at))
          .all();
        for (const p of due)
          tx.insert(syncJobs)
            .values({ project_id: p.id, trigger: 'auto' })
            .onConflictDoNothing()
            .run();
        return tx
          .select({ id: syncJobs.id })
          .from(syncJobs)
          .where(eq(syncJobs.status, 'pending'))
          .leftJoin(projectPolicy, eq(projectPolicy.project_id, syncJobs.project_id))
          .orderBy(
            sql`case when ${syncJobs.trigger}='manual' then 0 when ${projectPolicy.tier}='priority' then 1 when ${projectPolicy.tier}='low' then 3 else 2 end`,
            syncJobs.id,
          )
          .all();
      },
      { behavior: 'immediate' },
    );
    for (const job of pending) await runJob(db, job.id);
    await drainIndexSubmissions(db);
    await recordJobFinish(db, 'github-sync', true, Date.now() - start, null);
  } catch (err) {
    await recordJobFinish(db, 'github-sync', false, Date.now() - start, String(err));
    throw err;
  }
}
