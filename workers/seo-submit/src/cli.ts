import {
  and,
  createDb,
  createPool,
  eq,
  isNotNull,
  projects,
  releases,
  sites,
  writeSystemLog,
  type Db,
} from '@cncopy/db';
import { ReleaseStatus, SiteStatus, ProjectStatus } from '@cncopy/shared';
import { indexNowSubmitUrl } from './submit';

/**
 * seo-submit worker 主流程:
 *  1. 扫描 ACTIVE 站点,构造每个站最近的公开 Release URL(与 sitemap 同源);
 *  2. 若配置 INDEXNOW_KEY,逐条提交到 IndexNow(indexnow.org);
 *  3. 全程 best-effort:单站失败不影响其他站,不阻塞发布。
 *
 * 说明:Release 删除/下线在公开站自动隐藏(sitemap/robots 只含可索引 URL),
 * 本 worker 只负责「新增/更新」的主动推送。
 */

interface SubmitOutcome {
  siteId: number;
  submitted: number;
  skipped: number;
  error?: string;
}

async function submitSite(
  db: Db,
  site: typeof sites.$inferSelect,
  indexNowKey: string,
): Promise<SubmitOutcome> {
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
    );

  // 仅提交最近 10 个 Release 的 URL(主动提交最新内容,无需全量)。
  const urls = rows
    .slice(0, 10)
    .map((r) => `https://${site.domain}/releases/${encodeURIComponent(r.tag)}`);

  if (urls.length === 0) return { siteId: site.id, submitted: 0, skipped: 0 };

  let submitted = 0;
  let lastErr: string | undefined;
  for (const url of urls) {
    try {
      const endpoint = indexNowSubmitUrl(indexNowKey, url);
      const resp = await fetch(endpoint, { method: 'GET', signal: AbortSignal.timeout(10_000) });
      // 2xx 与 429(IndexNow 侧限流回压)均视为已送达,不阻塞提交循环。
      if (resp.ok || resp.status === 429) submitted++;
      else lastErr = `IndexNow HTTP ${resp.status}: ${url}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }

  return { siteId: site.id, submitted, skipped: urls.length - submitted, error: lastErr };
}

async function main(): Promise<void> {
  const indexNowKey = (process.env.INDEXNOW_KEY ?? '').trim();

  const pool = createPool();
  const db = createDb(pool);
  try {
    if (!indexNowKey) {
      await writeSystemLog(db, {
        service: 'seo-submit',
        level: 'warn',
        message: 'seo submit cycle skipped',
        context: { reason: 'INDEXNOW_KEY not configured' },
      });
      console.log(JSON.stringify({ event: 'seo_submit_skipped', reason: 'INDEXNOW_KEY not configured' }));
      return;
    }

    const activeSites = await db
      .select({ site: sites })
      .from(sites)
      .innerJoin(projects, eq(sites.project_id, projects.id))
      .where(and(eq(sites.status, SiteStatus.ACTIVE), eq(projects.status, ProjectStatus.ACTIVE)))
      .then((rows) => rows.map((r) => r.site));

    let sitesCount = 0;
    let submitted = 0;
    let errored = 0;

    for (const site of activeSites) {
      sitesCount++;
      const result = await submitSite(db, site, indexNowKey);
      submitted += result.submitted;
      if (result.error) {
        errored++;
        console.error(JSON.stringify({ event: 'seo_submit_error', site: site.domain, message: result.error }));
      }
    }

    await writeSystemLog(db, {
      service: 'seo-submit',
      level: errored > 0 ? 'warn' : 'info',
      message: 'seo submit cycle completed',
      context: { sites: sitesCount, submitted, errored },
    });

    console.log(JSON.stringify({ event: 'seo_submit_completed', sites: sitesCount, submitted, errored }));
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});