import {
  and,
  count,
  downloadEvents,
  downloadSessions,
  downloadTickets,
  eq,
  freeQuotaGrants,
  gte,
  isNotNull,
  lt,
  releaseAssets,
  sites,
  sql,
  type Db,
} from '@cncopy/db';
import type { StatsRange } from './stats-range';

export function trafficFilters({ from, to, siteId }: StatsRange) {
  return {
    sessionWhere: and(
      from ? gte(downloadSessions.created_at, from) : undefined,
      lt(downloadSessions.created_at, to),
      siteId === null ? undefined : eq(downloadSessions.site_id, siteId),
    ),
    eventWhere: and(
      from ? gte(downloadEvents.created_at, from) : undefined,
      lt(downloadEvents.created_at, to),
      siteId === null ? undefined : eq(downloadEvents.site_id, siteId),
    ),
  };
}

// 仪表盘、统计页及 CSV 共享同一时间窗口和数据来源。一个网关请求对应一条会话记录。
export function readTrafficStats(db: Db, range: StatsRange) {
  const { from, to, siteId } = range;
  const { sessionWhere, eventWhere } = trafficFilters(range);
  const bySite = db
    .select({
      siteId: downloadSessions.site_id,
      total: count(),
      completed: sql<number>`COUNT(CASE WHEN ${downloadSessions.outcome} = 'success' THEN 1 END)`,
      fullTransfers: sql<number>`COUNT(CASE WHEN ${downloadSessions.outcome} = 'success'
      AND ${downloadSessions.request_count} > 0 AND ${downloadSessions.range_count} = 0
      AND ${releaseAssets.size} > 0 AND ${downloadSessions.bytes_sent} >= ${releaseAssets.size}
      THEN 1 END)`,
      bytesSent: sql<number>`COALESCE(SUM(${downloadSessions.bytes_sent}), 0)`,
      originBytes: sql<number>`COALESCE(SUM(${downloadSessions.origin_bytes}), 0)`,
      cacheHitBytes: sql<number>`COALESCE(SUM(${downloadSessions.cache_hit_bytes}), 0)`,
    })
    .from(downloadSessions)
    .leftJoin(releaseAssets, eq(downloadSessions.asset_id, releaseAssets.id))
    .where(sessionWhere)
    .groupBy(downloadSessions.site_id)
    .all();

  const empty = {
    total: 0,
    completed: 0,
    fullTransfers: 0,
    bytesSent: 0,
    originBytes: 0,
    cacheHitBytes: 0,
  };
  const downloads = { ...empty };
  for (const row of bySite) {
    for (const key of Object.keys(empty) as (keyof typeof empty)[]) downloads[key] += row[key];
  }
  const siteDownloads = new Map(bySite.map((r) => [r.siteId, r]));

  const siteEvents = db
    .select({
      siteId: downloadEvents.site_id,
      channel: downloadEvents.channel,
      count: count(),
      bytes: sql<number>`COALESCE(SUM(${downloadEvents.bytes_sent}), 0)`,
    })
    .from(downloadEvents)
    .where(eventWhere)
    .groupBy(downloadEvents.channel, downloadEvents.site_id)
    .all();
  const totals = new Map<string, { channel: string; count: number; bytes: number }>();
  const siteRedirects = new Map<number, number>();
  let redirects = 0;
  for (const { siteId: id, channel, count: n, bytes } of siteEvents) {
    const row = totals.get(channel) ?? { channel, count: 0, bytes: 0 };
    row.count += n;
    row.bytes += bytes;
    totals.set(channel, row);
    if (channel === 'github' || channel === 'pan' || channel.startsWith('pan:')) {
      siteRedirects.set(id, (siteRedirects.get(id) ?? 0) + n);
      redirects += n;
    }
  }
  const channels = Array.from(totals.values());

  // 成功以实际签发为准，过期或撤销不改变历史结果。失败不生成票据，只能从事件统计。
  const siteTickets = db
    .select({ siteId: downloadTickets.site_id, n: count() })
    .from(downloadTickets)
    .where(
      and(
        isNotNull(downloadTickets.code_id),
        from ? gte(downloadTickets.created_at, from) : undefined,
        lt(downloadTickets.created_at, to),
        siteId === null ? undefined : eq(downloadTickets.site_id, siteId),
      ),
    )
    .groupBy(downloadTickets.site_id)
    .all();
  const success = siteTickets.reduce((n, r) => n + r.n, 0);
  const siteRedeems = new Map(siteTickets.map((r) => [r.siteId, r.n]));
  const failed = channels.reduce(
    (n, c) =>
      c.channel === 'redeem_fail' || c.channel.startsWith('redeem_fail:') ? n + c.count : n,
    0,
  );
  const siteRanking = db
    .select({
      siteId: sites.id,
      domain: sites.domain,
      nameZh: sites.name_zh,
      brandName: sites.brand_name,
    })
    .from(sites)
    .where(siteId === null ? undefined : eq(sites.id, siteId))
    .all()
    .map((site) => {
      const detail = siteDownloads.get(site.siteId) ?? empty;
      return {
        ...site,
        ...detail,
        redirects: siteRedirects.get(site.siteId) ?? 0,
        redeems: siteRedeems.get(site.siteId) ?? 0,
        successRate: detail.total ? detail.completed / detail.total : null,
      };
    })
    .sort((a, b) => b.fullTransfers - a.fullTransfers || b.total - a.total || a.siteId - b.siteId);
  const freeDirect = db
    .select({
      grants: sql<number>`COUNT(DISTINCT ${freeQuotaGrants.ticket_id})`,
      uniqueVisitors: sql<number>`COUNT(DISTINCT ${freeQuotaGrants.visitor_id_hash})`,
    })
    .from(freeQuotaGrants)
    .where(
      and(
        from ? gte(freeQuotaGrants.created_at, from) : undefined,
        lt(freeQuotaGrants.created_at, to),
        siteId === null ? undefined : eq(freeQuotaGrants.site_id, siteId),
      ),
    )
    .get()!;
  return {
    downloads,
    siteRanking,
    channels,
    redirects,
    freeDirect,
    redeems: { success, failed, total: success + failed },
  };
}
