import { NextResponse } from 'next/server';
import { and, count, eq, gte, gt, or, sql } from '@cncopy/db';
import {
  createDb,
  projects,
  sites,
  releases,
  assetDistributions,
  downloadEvents,
  downloadTickets,
  redeemBatches,
  adEvents,
  gatewayNodes,
  gatewayMetrics,
} from '@cncopy/db';
import { getPool } from '@/lib/db';
import { readServiceUsage } from '@cncopy/observability';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 今天 00:00:00 本地时间对应的 Date(用于 SQL 比较) */
function todayStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const db = createDb(getPool());
  const today = todayStart();

  // ── 基础计数 ──
  const [projectCount, siteCount, releaseCount] = await Promise.all([
    db.select({ n: count() }).from(projects).then((r) => r[0]?.n ?? 0),
    db.select({ n: count() }).from(sites).then((r) => r[0]?.n ?? 0),
    db.select({ n: count() }).from(releases).then((r) => r[0]?.n ?? 0),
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
    .leftJoin(releases, eq(releases.project_id, projects.id))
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
            or(eq(assetDistributions.status, 'READY'), eq(assetDistributions.status, 'AUTH_REQUIRED')),
          ),
        )
    )
      .map((r) => r.project_id)
      .filter((id): id is number => typeof id === 'number'),
  );

  const nowMs = Date.now();
  const STALE_SYNC_MS = 48 * 3600 * 1000;
  const AUTH_WARN_MS = 30 * 86400 * 1000;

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
    // 待上传网盘(PENDING 状态的 PAN Distribution)
    db
      .select({ count: count() })
      .from(assetDistributions)
      .where(
        and(eq(assetDistributions.type, 'PAN'), eq(assetDistributions.status, 'PENDING')),
      )
      .then((r) => r[0]?.count ?? 0),

    // GitHub 同步错误项目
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
          or(
            eq(projects.sync_status, 'error'),
            gt(projects.consecutive_failures, 0),
          ),
        ),
      ),

    // 禁用站点
    db
      .select({ count: count() })
      .from(sites)
      .where(eq(sites.status, 'DISABLED'))
      .then((r) => r[0]?.count ?? 0),
  ]);

  // ── 今日下载统计 ──
  const [todayDownloads, todayDownloadChannels, todayDownloadBySite] = await Promise.all([
    db
      .select({ n: count() })
      .from(downloadEvents)
      .where(gte(downloadEvents.created_at, today))
      .then((r) => r[0]?.n ?? 0),

    // 按渠道分组
    db
      .select({
        channel: downloadEvents.channel,
        n: count(),
        total_bytes: sql<number>`COALESCE(SUM(${downloadEvents.bytes_sent}), 0)`,
      })
      .from(downloadEvents)
      .where(gte(downloadEvents.created_at, today))
      .groupBy(downloadEvents.channel),

    // 按站点分组(供仪表盘「分站点」拆解)
    db
      .select({
        site_id: downloadEvents.site_id,
        domain: sites.domain,
        name_zh: sites.name_zh,
        brand_name: sites.brand_name,
        n: count(),
      })
      .from(downloadEvents)
      .leftJoin(sites, eq(downloadEvents.site_id, sites.id))
      .where(gte(downloadEvents.created_at, today))
      .groupBy(downloadEvents.site_id)
      .orderBy(sql`${count()} DESC`)
      .limit(8),
  ]);

  const todayDownloadBytes = todayDownloadChannels.reduce(
    (sum, c) => sum + (c.total_bytes ?? 0),
    0,
  );

  // ── 今日兑换统计 ──
  const [todayRedeems, todayRedeemSuccess, todayRedeemFail, activeBatches] =
    await Promise.all([
      // 今日创建的 Ticket
      db
        .select({ n: count() })
        .from(downloadTickets)
        .where(gte(downloadTickets.created_at, today))
        .then((r) => r[0]?.n ?? 0),

      // 今日成功兑换(ACTIVE ticket)
      db
        .select({ n: count() })
        .from(downloadTickets)
        .where(
          and(
            gte(downloadTickets.created_at, today),
            eq(downloadTickets.status, 'ACTIVE'),
          ),
        )
        .then((r) => r[0]?.n ?? 0),

      // 今日失败/过期
      db
        .select({ n: count() })
        .from(downloadTickets)
        .where(
          and(
            gte(downloadTickets.created_at, today),
            or(
              eq(downloadTickets.status, 'EXPIRED'),
              eq(downloadTickets.status, 'REVOKED'),
            ),
          ),
        )
        .then((r) => r[0]?.n ?? 0),

      // 活跃批次
      db.select({ n: count() }).from(redeemBatches).then((r) => r[0]?.n ?? 0),
    ]);

  // ── 今日广告统计 ──
  const [todayAdImpressions, todayAdClicks, todayAdViewable] = await Promise.all([
    db
      .select({ n: count() })
      .from(adEvents)
      .where(
        and(eq(adEvents.event_type, 'rendered'), gte(adEvents.created_at, today)),
      )
      .then((r) => r[0]?.n ?? 0),
    db
      .select({ n: count() })
      .from(adEvents)
      .where(
        and(eq(adEvents.event_type, 'click'), gte(adEvents.created_at, today)),
      )
      .then((r) => r[0]?.n ?? 0),
    db
      .select({ n: count() })
      .from(adEvents)
      .where(
        and(eq(adEvents.event_type, 'viewable'), gte(adEvents.created_at, today)),
      )
      .then((r) => r[0]?.n ?? 0),
  ]);

  // ── 网关节点状态 ──
  const nodes = await db.select().from(gatewayNodes).orderBy(gatewayNodes.id);

  // 最近一次节点指标
  const nodeMetrics = await Promise.all(
    nodes.map(async (node) => {
      const metrics = await db
        .select()
        .from(gatewayMetrics)
        .where(eq(gatewayMetrics.node_id, node.node_id))
        .orderBy(sql`${gatewayMetrics.reported_at} DESC`)
        .limit(1);
      return { node_id: node.node_id, metrics: metrics[0] ?? null };
    }),
  );

  const nodeStatus = nodes.map((node) => {
    const m = nodeMetrics.find((nm) => nm.node_id === node.node_id);
    const metric = m?.metrics;
    return {
      id: node.id,
      node_id: node.node_id,
      name: node.name,
      endpoint: node.endpoint,
      region: node.region,
      enabled: node.enabled,
      last_heartbeat: node.last_heartbeat_at,
      healthy: metric?.healthy ?? null,
      disk_usage: metric?.disk_usage ?? null,
      bandwidth_usage: metric?.bandwidth_usage ?? null,
      cache_hit_ratio: metric?.cache_hit_ratio ?? null,
      cpu_percent: metric?.cpu_percent ?? null,
      memory_bytes: metric?.memory_bytes ?? null,
      active_connections: metric?.active_connections ?? 0,
    };
  });

  // ── 汇总响应 ──
  return NextResponse.json({
    overview: {
      projects: projectCount,
      sites: siteCount,
      releases: releaseCount,
      disabled_sites: disabledSites,
    },
    site_health: siteHealth,
    todos: {
      pending_pan: pendingPan,
      sync_errors: syncErrors,
      disabled_sites: disabledSites,
    },
    today: {
      downloads: {
        total: todayDownloads,
        by_channel: todayDownloadChannels,
        by_site: todayDownloadBySite,
        total_bytes: todayDownloadBytes,
      },
      redeems: {
        total: todayRedeems,
        success: todayRedeemSuccess,
        failed: todayRedeemFail,
        active_batches: activeBatches,
      },
      ads: {
        impressions: todayAdImpressions,
        clicks: todayAdClicks,
        viewable: todayAdViewable,
        ctr:
          todayAdImpressions > 0
            ? ((todayAdClicks / todayAdImpressions) * 100).toFixed(2)
            : '0.00',
      },
    },
    nodes: nodeStatus,
    // 服务进程占用（web / admin 各自上报，含跨进程的 web）。
    services: readServiceUsage(getPool()),
  });
}