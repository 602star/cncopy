import {
  and,
  desc,
  eq,
  isNotNull,
  projects,
  releases,
  sites,
  writeSystemLog,
  type Db,
} from '@cncopy/db';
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
      // 2xx 与 429(IndexNow 侧限流回压)均视为已送达,不阻塞提交循环。
      if (resp.ok || resp.status === 429) submitted++;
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
  const indexNowKey = (opts?.indexNowKey ?? process.env.INDEXNOW_KEY ?? '').trim();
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
  const indexNowKey = (opts?.indexNowKey ?? process.env.INDEXNOW_KEY ?? '').trim();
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
