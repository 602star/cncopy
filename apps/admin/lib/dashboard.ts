import { panReminderCount } from './pan-directory';
import { gatewaySnapshot } from '@cncopy/services';
import { and, count, eq, gte, gt, or, sql, lt, inArray } from '@cncopy/db';
import {
  downloadFeedback as feedback, desc, isNull,
  projects,
  sites,
  releases,
  assetDistributions,
  redeemBatches,
  adEvents,
} from '@cncopy/db';
import { readTrafficStats } from './traffic-stats';
import { parseStatsRange } from './stats-range';
import type { ApiDb } from './api';

const STALE_SYNC_MS = 48 * 3600 * 1000;
const AUTH_WARN_MS = 30 * 86400 * 1000;

/**
 * 聚合后台仪表盘所需的全量概览数据（站点健康待办、今日下载/兑换/广告、网关节点与进程占用）。
 */
export async function getDashboardOverview(db: ApiDb, now = new Date()) {
  const range = parseStatsRange(new URLSearchParams('range=today'), now);
  const today = range.from!;

  // ── 基础计数 ──
  const [projectCount, siteCount, releaseCount] = await Promise.all([
    db
      .select({ n: count() })
      .from(projects)
      .then((r) => r[0]?.n ?? 0),
    db
      .select({ n: count() })
      .from(sites)
      .then((r) => r[0]?.n ?? 0),
    db
      .select({ n: count() })
      .from(releases)
      .then((r) => r[0]?.n ?? 0),
  ]);

  // ── 站点健康概览(per site，含待办巡检项) ──
  const siteRows = await db
    .select({
      id: sites.id,
      domain: sites.domain,
      name_zh: sites.name_zh,
      brand_name: sites.brand_name,
      logo_url: sites.logo_url,
      seo_json: sites.seo_json,
      status: sites.status,
      project_id: projects.id,
      project_name: projects.name,
      project_status: projects.status,
      last_sync_at: projects.last_sync_at,
      sync_status: projects.sync_status,
      consecutive_failures: projects.consecutive_failures,
      last_error: projects.last_error,
      authorization_expires_at: projects.authorization_expires_at,
      release_count: count(releases.id),
    })
    .from(sites)
    .leftJoin(projects, eq(sites.project_id, projects.id))
    .leftJoin(
      releases,
      and(
        eq(sites.project_id, releases.project_id),
        eq(releases.draft, false),
        inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
      ),
    )
    .groupBy(sites.id)
    .orderBy(sites.id);

  // 查询已配置就绪网盘的项目集合
  const readyPanProjects = new Set(
    (
      await db
        .select({ project_id: assetDistributions.project_id })
        .from(assetDistributions)
        .where(
          and(
            eq(assetDistributions.type, 'PAN'),
            sql`${assetDistributions.pan_health} IS NOT 'dead'`,
            or(
              eq(assetDistributions.status, 'READY'),
              eq(assetDistributions.status, 'AUTH_REQUIRED'),
            ),
          ),
        )
    )
      .map((r) => r.project_id)
      .filter((id): id is number => typeof id === 'number'),
  );

  const nowMs = now.getTime();
  const siteHealth = siteRows.map((r) => {
    const sync_ok = r.sync_status !== 'error' && (r.consecutive_failures ?? 0) === 0;
    const has_releases = (r.release_count ?? 0) > 0;
    const issues: Array<{ label: string; href: string }> = [];

    if (!sync_ok) {
      issues.push({ label: '同步异常', href: '/sync' });
    } else if (r.last_sync_at && nowMs - r.last_sync_at.getTime() > STALE_SYNC_MS) {
      issues.push({ label: '超 48h 未同步', href: '/sync' });
    }
    if (!has_releases) {
      issues.push({ label: '暂无发布', href: '/releases' });
    }
    if (r.project_id && !readyPanProjects.has(r.project_id)) {
      issues.push({ label: '缺网盘链接', href: '/pan' });
    }
    if (r.authorization_expires_at) {
      const rem = r.authorization_expires_at.getTime() - nowMs;
      if (rem <= 0) issues.push({ label: '授权已过期', href: '/projects' });
      else if (rem <= AUTH_WARN_MS) issues.push({ label: '授权将到期', href: '/projects' });
    }
    const seoObj = (r.seo_json ?? {}) as Record<string, unknown>;
    const hasDesc = typeof seoObj.description === 'string' && seoObj.description.trim().length > 0;
    const hasLogo = Boolean(r.logo_url || seoObj.logo);
    if (!hasDesc || !hasLogo) {
      issues.push({ label: 'SEO/Logo 待补全', href: '/sites' });
    }

    return {
      ...r,
      sync_ok,
      has_releases,
      issues,
    };
  });

  // ── 待办列表 ──
  const [pendingPan, syncErrors, disabledSites] = await Promise.all([
    db
      .select({ count: count() })
      .from(assetDistributions)
      .where(and(eq(assetDistributions.type, 'PAN'), eq(assetDistributions.status, 'PENDING')))
      .then((r) => r[0]?.count ?? 0),

    db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        github_owner: projects.github_owner,
        github_repo: projects.github_repo,
        sync_status: projects.sync_status,
        consecutive_failures: projects.consecutive_failures,
        last_error: projects.last_error,
        last_sync_at: projects.last_sync_at,
      })
      .from(projects)
      .where(
        and(
          eq(projects.status, 'ACTIVE'),
          or(eq(projects.sync_status, 'error'), gt(projects.consecutive_failures, 0)),
        ),
      ),

    db
      .select({ count: count() })
      .from(sites)
      .where(eq(sites.status, 'DISABLED'))
      .then((r) => r[0]?.count ?? 0),
  ]);

  const traffic = db.transaction((tx) => readTrafficStats(tx, range));
  const todayDownloadBySite = traffic.siteRanking
    .filter((s) => s.total > 0)
    .sort((a, b) => b.total - a.total || a.siteId - b.siteId)
    .slice(0, 8)
    .map((s) => ({
      site_id: s.siteId,
      domain: s.domain,
      name_zh: s.nameZh,
      brand_name: s.brandName,
      n: s.total,
    }));
  const activeBatches = db.select({ n: count() }).from(redeemBatches).get()!.n;

  const adCounts = db
    .select({ type: adEvents.event_type, n: count() })
    .from(adEvents)
    .where(and(gte(adEvents.created_at, today), lt(adEvents.created_at, range.to)))
    .groupBy(adEvents.event_type)
    .all();
  const ads = Object.fromEntries(adCounts.map(({ type, n }) => [type, n]));
  const todayAdImpressions = ads.rendered ?? 0;
  const todayAdClicks = ads.click ?? 0;
  const todayAdViewable = ads.viewable ?? 0;

  // ── 网关节点状态 ──
  const nodeStatus = gatewaySnapshot(db, now).map((node) => {
    const metric = node.latest;
    return {
      id: node.id,
      node_id: node.node_id,
      name: node.name,
      endpoint: node.endpoint,
      region: node.region,
      enabled: node.enabled,
      last_heartbeat: node.last_heartbeat_at,
      healthy: node.enabled ? node.health === 'ready' : null,
      disk_usage: metric?.disk_usage ?? null,
      bandwidth_usage: metric?.bandwidth_usage ?? null,
      cache_hit_ratio: metric?.cache_hit_ratio ?? null,
      cpu_percent: metric?.cpu_percent ?? null,
      memory_bytes: metric?.memory_bytes ?? null,
      active_connections: metric?.active_connections ?? 0,
    };
  });

  return {
    overview: {
      projects: projectCount,
      sites: siteCount,
      releases: releaseCount,
      disabled_sites: disabledSites,
    },
    site_health: siteHealth,
    todos: {
      feedback: db.select({ id: feedback.id, domain: sites.domain, reason: feedback.reason, target: feedback.target,
        reports: feedback.reports, updated_at: feedback.updated_at })
        .from(feedback).innerJoin(sites, eq(sites.id, feedback.site_id))
        .where(isNull(feedback.resolved_at)).orderBy(desc(feedback.updated_at)).all(),
      pending_pan: pendingPan,
      outdated_pan: panReminderCount(db),
      sync_errors: syncErrors,
      disabled_sites: disabledSites,
    },
    today: {
      downloads: {
        total: traffic.downloads.total,
        completed: traffic.downloads.completed,
        full_transfers: traffic.downloads.fullTransfers,
        by_channel: traffic.channels.map(({ channel, count, bytes }) => ({
          channel,
          n: count,
          total_bytes: bytes,
        })),
        by_site: todayDownloadBySite,
        total_bytes: traffic.downloads.bytesSent,
      },
      redirects: traffic.redirects,
      free_grants: traffic.freeDirect.grants,
      redeems: { ...traffic.redeems, active_batches: activeBatches },
      ads: {
        impressions: todayAdImpressions,
        clicks: todayAdClicks,
        viewable: todayAdViewable,
        ctr:
          todayAdImpressions > 0 ? ((todayAdClicks / todayAdImpressions) * 100).toFixed(2) : '0.00',
      },
    },
    nodes: nodeStatus,
  };
}
