import {
  and,
  asc,
  sql,
  indexSubmissions,
  lte,
  desc,
  eq,
  isNotNull,
  projects,
  releases,
  settings,
  SETTINGS_KEYS,
  sites,
  writeSystemLog,
  type Db,
} from '@cncopy/db';

function resolveIndexNowKey(db: Db, explicit?: string): string {
  if (explicit !== undefined) return explicit.trim();
  try {
    const row = db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, SETTINGS_KEYS.SEO_INDEXNOW_KEY))
      .get();
    const fromDb = (row?.value ?? '').trim();
    if (fromDb) return fromDb;
  } catch {
    // settings 表不存在时回退环境变量
  }
  return (process.env.INDEXNOW_KEY ?? '').trim();
}
import { ProjectStatus, ReleaseStatus, SiteStatus } from '@cncopy/shared';
import { indexNowSubmitUrl } from './submit';

/**
 * seo-submit 执行器（供 CLI 与 github-sync 共用）：
 *  - 扫描 ACTIVE 站点最近 10 个公开 Release URL（按 published_at 倒序）；
 *  - 若配置 INDEXNOW_KEY，逐条提交到 IndexNow；
 *  - 全程 best-effort：单条/单站失败不影响其余站点，也不阻塞发布或同步。
 */

export type FetchLike = (
  input: string,
  init?: { method?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

export interface SubmitOutcome {
  siteId: number;
  domain: string;
  submitted: number;
  skipped: number;
  error?: string;
}

export interface SubmitCycleSummary {
  skipped: boolean;
  reason?: string;
  sites: number;
  submitted: number;
  errored: number;
  outcomes: SubmitOutcome[];
}

export interface SubmitOptions {
  indexNowKey?: string;
  fetchImpl?: FetchLike;
  /** 最多提交的 Release 数量（默认 10）。 */
  limit?: number;
  /** 是否写入 system_logs（默认 true）。 */
  writeLog?: boolean;
}

export async function submitSiteReleases(
  db: Db,
  site: Pick<typeof sites.$inferSelect, 'id' | 'project_id' | 'domain'>,
  indexNowKey: string,
  opts?: { fetchImpl?: FetchLike; limit?: number },
): Promise<SubmitOutcome> {
  const limit = opts?.limit ?? 10;
  const fetchFn: FetchLike = opts?.fetchImpl ?? ((url, init) => fetch(url, init));

  const rows = await db
    .select({ tag: releases.tag })
    .from(releases)
    .where(
      and(
        eq(releases.project_id, site.project_id),
        eq(releases.draft, false),
        eq(releases.status, ReleaseStatus.ACTIVE),
        isNotNull(releases.published_at),
      ),
    )
    .orderBy(desc(releases.published_at))
    .limit(limit);

  const urls = rows.map((r) => `https://${site.domain}/releases/${encodeURIComponent(r.tag)}`);
  if (urls.length === 0) {
    return { siteId: site.id, domain: site.domain, submitted: 0, skipped: 0 };
  }

  let submitted = 0;
  let lastErr: string | undefined;
  for (const url of urls) {
    try {
      const endpoint = indexNowSubmitUrl(indexNowKey, url);
      const resp = await fetchFn(endpoint, { method: 'GET', signal: AbortSignal.timeout(10_000) });
      if (resp.ok) submitted++;
      else lastErr = `IndexNow HTTP ${resp.status}: ${url}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }

  return {
    siteId: site.id,
    domain: site.domain,
    submitted,
    skipped: urls.length - submitted,
    error: lastErr,
  };
}

/**
 * 为指定项目下的所有 ACTIVE 站点推送最新公开 Release URL（供 github-sync 在有写入变更后调用）。
 * 未配置 INDEXNOW_KEY 时静默跳过（零网络、零日志噪音）。
 */
export async function submitProjectReleases(
  db: Db,
  projectId: number,
  opts?: SubmitOptions,
): Promise<SubmitCycleSummary> {
  const indexNowKey = resolveIndexNowKey(db, opts?.indexNowKey);
  if (!indexNowKey) {
    return {
      skipped: true,
      reason: 'INDEXNOW_KEY not configured',
      sites: 0,
      submitted: 0,
      errored: 0,
      outcomes: [],
    };
  }

  const activeSites = await db
    .select({ site: sites })
    .from(sites)
    .innerJoin(projects, eq(sites.project_id, projects.id))
    .where(
      and(
        eq(sites.project_id, projectId),
        eq(sites.status, SiteStatus.ACTIVE),
        eq(projects.status, ProjectStatus.ACTIVE),
      ),
    )
    .then((rows) => rows.map((r) => r.site));

  if (activeSites.length === 0) {
    return { skipped: false, sites: 0, submitted: 0, errored: 0, outcomes: [] };
  }

  let submitted = 0;
  let errored = 0;
  const outcomes: SubmitOutcome[] = [];

  for (const site of activeSites) {
    const result = await submitSiteReleases(db, site, indexNowKey, {
      fetchImpl: opts?.fetchImpl,
      limit: opts?.limit,
    });
    outcomes.push(result);
    submitted += result.submitted;
    if (result.error) errored++;
  }

  if (opts?.writeLog !== false && (submitted > 0 || errored > 0)) {
    await writeSystemLog(db, {
      service: 'seo-submit',
      level: errored > 0 ? 'warn' : 'info',
      message: 'seo submit project releases completed',
      context: { project_id: projectId, sites: activeSites.length, submitted, errored },
    });
  }

  return {
    skipped: false,
    sites: activeSites.length,
    submitted,
    errored,
    outcomes,
  };
}

/**
 * 扫描全部 ACTIVE 站点并提交各自最新公开 Release URL（供 CLI 手动/定时全量推送调用）。
 */
export async function submitAllActiveSites(
  db: Db,
  opts?: SubmitOptions,
): Promise<SubmitCycleSummary> {
  const indexNowKey = resolveIndexNowKey(db, opts?.indexNowKey);
  if (!indexNowKey) {
    if (opts?.writeLog !== false) {
      await writeSystemLog(db, {
        service: 'seo-submit',
        level: 'warn',
        message: 'seo submit cycle skipped',
        context: { reason: 'INDEXNOW_KEY not configured' },
      });
    }
    return {
      skipped: true,
      reason: 'INDEXNOW_KEY not configured',
      sites: 0,
      submitted: 0,
      errored: 0,
      outcomes: [],
    };
  }

  const activeSites = await db
    .select({ site: sites })
    .from(sites)
    .innerJoin(projects, eq(sites.project_id, projects.id))
    .where(and(eq(sites.status, SiteStatus.ACTIVE), eq(projects.status, ProjectStatus.ACTIVE)))
    .then((rows) => rows.map((r) => r.site));

  let submitted = 0;
  let errored = 0;
  const outcomes: SubmitOutcome[] = [];

  for (const site of activeSites) {
    const result = await submitSiteReleases(db, site, indexNowKey, {
      fetchImpl: opts?.fetchImpl,
      limit: opts?.limit,
    });
    outcomes.push(result);
    submitted += result.submitted;
    if (result.error) errored++;
  }

  if (opts?.writeLog !== false) {
    await writeSystemLog(db, {
      service: 'seo-submit',
      level: errored > 0 ? 'warn' : 'info',
      message: 'seo submit cycle completed',
      context: { sites: activeSites.length, submitted, errored },
    });
  }

  return {
    skipped: false,
    sites: activeSites.length,
    submitted,
    errored,
    outcomes,
  };
}

// 一轮最多 20 条，原子认领后再请求网络。进程中断时租约自动到期。
export async function drainIndexSubmissions(db: Db, opts?: SubmitOptions) {
  const key = resolveIndexNowKey(db, opts?.indexNowKey);
  if (!key) return;
  const q = indexSubmissions;
  const now = Date.now();
  const jobs = db
    .select()
    .from(q)
    .where(lte(q.next_at, now))
    .orderBy(asc(q.next_at), asc(q.id))
    .limit(20)
    .all();
  const submit = async (job: typeof q.$inferSelect) => {
    const lease = Date.now() + 60000;
    if (
      !db
        .update(q)
        .set({ next_at: lease })
        .where(and(eq(q.id, job.id), lte(q.next_at, now)))
        .run().changes
    )
      return;
    const owns = and(eq(q.id, job.id), eq(q.next_at, lease));
    const target = db
      .select({ tag: releases.tag, domain: sites.domain })
      .from(sites)
      .innerJoin(projects, eq(sites.project_id, projects.id))
      .innerJoin(releases, eq(releases.project_id, projects.id))
      .where(
        and(
          eq(sites.id, job.site_id),
          eq(releases.id, job.release_id),
          eq(sites.status, 'ACTIVE'),
          eq(projects.status, 'ACTIVE'),
          eq(releases.status, 'ACTIVE'),
          eq(releases.draft, false),
          eq(releases.upstream_missing, false),
          isNotNull(releases.published_at),
        ),
      )
      .get();
    if (!target) {
      db.delete(q).where(owns).run();
      return;
    }
    const link = 'https://' + target.domain + '/releases/' + encodeURIComponent(target.tag);
    let limited = false;
    try {
      const result = await (opts?.fetchImpl ?? fetch)(indexNowSubmitUrl(key, link), {
        method: 'GET',
        signal: AbortSignal.timeout(4000),
      });
      if (result.ok) {
        db.delete(q).where(owns).run();
        return;
      }
      limited = result.status === 429;
    } catch {
      /* 超时或临时网络错误留待重试 */
    }
    db.update(q)
      .set({
        attempts: sql`attempts+1`,
        next_at: Date.now() + 300000 * 2 ** Math.min(job.attempts, 8),
      })
      .where(owns)
      .run();
    return limited;
  };
  for (let i = 0; i < jobs.length; i += 4) {
    if ((await Promise.all(jobs.slice(i, i + 4).map(submit))).some(Boolean)) break;
  }
}
