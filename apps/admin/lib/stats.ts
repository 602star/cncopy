import { readTrafficStats, trafficFilters } from './traffic-stats';
import {
  adEvents,
  and,
  count,
  desc,
  downloadEvents,
  downloadSessions,
  eq,
  gte,
  lt,
  type Db,
  isNotNull,
  members,
  redeemBatches,
  redeemCodes,
  releaseAssets,
  sql,
} from '@cncopy/db';
import type { StatsRange } from './stats-range';
import { readConversionStats } from './conversion-stats';

function whereOf(conds: unknown[]): any {
  const c = conds.filter((x) => x != null);
  if (c.length === 0) return undefined;
  return and(...(c as any));
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function aggregateByKey<K extends string | null>(
  rows: Array<{ key: K; count: number }>,
): Array<{ key: K; count: number }> {
  const map = new Map<K, number>();
  for (const row of rows) {
    map.set(row.key, (map.get(row.key) ?? 0) + row.count);
  }
  return Array.from(map.entries(), ([key, count]) => ({ key, count }));
}

function buildStatsQueries(db: Db, range: StatsRange) {
  const { from: sinceDate, to: untilDate, siteId: siteCond } = range;
  const { sessionWhere, eventWhere } = trafficFilters(range);

  const adWhere = whereOf([
    sinceDate ? gte(adEvents.created_at, sinceDate) : undefined,
    lt(adEvents.created_at, untilDate),
    siteCond != null ? eq(adEvents.site_id, siteCond) : undefined,
  ]);

  const readSessionSummary = () => {
    const [row] = db
      .select({
        total: sql<number>`COUNT(*)`,
        uv: sql<number>`COUNT(DISTINCT ${downloadSessions.ip_hash})`,
        hits: sql<number>`COALESCE(SUM(CASE WHEN ${downloadSessions.cache_mode} = 'HIT' THEN 1 ELSE 0 END), 0)`,
        resumed: sql<number>`COALESCE(SUM(CASE WHEN ${downloadSessions.range_count} > 0 THEN 1 ELSE 0 END), 0)`,
        viaCode: sql<number>`COALESCE(SUM(CASE WHEN ${downloadSessions.code_id} IS NOT NULL THEN 1 ELSE 0 END), 0)`,
        hasCity: sql<number>`COALESCE(SUM(CASE WHEN ${downloadSessions.city} IS NOT NULL THEN 1 ELSE 0 END), 0)`,
        hasAsn: sql<number>`COALESCE(SUM(CASE WHEN ${downloadSessions.asn_org} IS NOT NULL THEN 1 ELSE 0 END), 0)`,
      })
      .from(downloadSessions)
      .where(sessionWhere)
      .all();
    return {
      total: Number(row?.total) || 0,
      uv: Number(row?.uv) || 0,
      hits: Number(row?.hits) || 0,
      resumed: Number(row?.resumed) || 0,
      viaCode: Number(row?.viaCode) || 0,
      hasCity: (Number(row?.hasCity) || 0) > 0,
      hasAsn: (Number(row?.hasAsn) || 0) > 0,
    };
  };

  // 将 cache_mode / outcome / user_agent_class 三个低基数维度合并为单次扫描。
  const readCoreDimensions = (hasSessions: boolean) => {
    if (!hasSessions) {
      return {
        cacheModes: [] as Array<{ cache_mode: string | null; count: number }>,
        outcomes: [] as Array<{ outcome: string | null; count: number }>,
        deviceTypes: [] as Array<{ user_agent_class: string | null; count: number }>,
      };
    }
    const grouped = db
      .select({
        cache_mode: downloadSessions.cache_mode,
        outcome: downloadSessions.outcome,
        user_agent_class: downloadSessions.user_agent_class,
        count: count(),
      })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(
        downloadSessions.cache_mode,
        downloadSessions.outcome,
        downloadSessions.user_agent_class,
      )
      .all();

    return {
      cacheModes: aggregateByKey(grouped.map((r) => ({ key: r.cache_mode, count: r.count }))).map(
        ({ key, count: n }) => ({ cache_mode: key, count: n }),
      ),
      outcomes: aggregateByKey(grouped.map((r) => ({ key: r.outcome, count: r.count }))).map(
        ({ key, count: n }) => ({ outcome: key, count: n }),
      ),
      deviceTypes: aggregateByKey(
        grouped.map((r) => ({ key: r.user_agent_class, count: r.count })),
      ).map(({ key, count: n }) => ({ user_agent_class: key, count: n })),
    };
  };

  // 将每日趋势与国家分布合并为单次扫描。
  const readTrendAndCountries = (hasSessions: boolean) => {
    if (!hasSessions) {
      return {
        trend: [] as Array<{ date: string; count: number }>,
        countries: [] as Array<{ country: string | null; count: number }>,
      };
    }
    const dateExpr = sql<string>`DATE(${downloadSessions.created_at}, 'unixepoch', '+8 hours')`;
    const grouped = db
      .select({
        date: dateExpr,
        country: downloadSessions.country,
        count: count(),
      })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(dateExpr, downloadSessions.country)
      .all();

    const trendMap = new Map<string, number>();
    const countryMap = new Map<string | null, number>();
    for (const row of grouped) {
      trendMap.set(row.date, (trendMap.get(row.date) ?? 0) + row.count);
      countryMap.set(row.country, (countryMap.get(row.country) ?? 0) + row.count);
    }
    const trend = Array.from(trendMap.entries(), ([date, n]) => ({ date, count: n })).sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const countries = Array.from(countryMap.entries(), ([country, n]) => ({ country, count: n }));
    return { trend, countries };
  };

  const readGeoAndAssets = (summary: ReturnType<typeof readSessionSummary>) => {
    const cities = summary.hasCity
      ? db
          .select({ city: downloadSessions.city, count: count() })
          .from(downloadSessions)
          .where(whereOf([sessionWhere, isNotNull(downloadSessions.city)]))
          .groupBy(downloadSessions.city)
          .orderBy(desc(sql`COUNT(*)`))
          .limit(20)
          .all()
      : [];

    const asnOrgs = summary.hasAsn
      ? db
          .select({ asn_org: downloadSessions.asn_org, count: count() })
          .from(downloadSessions)
          .where(whereOf([sessionWhere, isNotNull(downloadSessions.asn_org)]))
          .groupBy(downloadSessions.asn_org)
          .orderBy(desc(sql`COUNT(*)`))
          .limit(20)
          .all()
      : [];

    const topAssets =
      summary.total > 0
        ? db
            .select({
              asset_id: downloadSessions.asset_id,
              name: releaseAssets.name,
              count: count(),
            })
            .from(downloadSessions)
            .innerJoin(releaseAssets, eq(downloadSessions.asset_id, releaseAssets.id))
            .where(sessionWhere)
            .groupBy(downloadSessions.asset_id, releaseAssets.name)
            .orderBy(desc(sql`COUNT(*)`))
            .limit(10)
            .all()
        : [];

    return { cities, asnOrgs, topAssets };
  };

  const readAdsAndReferrers = () => {
    const adByType = db
      .select({ event_type: adEvents.event_type, count: count() })
      .from(adEvents)
      .where(adWhere)
      .groupBy(adEvents.event_type)
      .all();
    const adTotalCount = adByType.reduce((sum, r) => sum + r.count, 0);
    const adMap = Object.fromEntries(adByType.map((r) => [r.event_type, r.count]));

    const referrers = db
      .select({ referrer: downloadEvents.referrer, count: count() })
      .from(downloadEvents)
      .where(eventWhere)
      .groupBy(downloadEvents.referrer)
      .all();

    return { adTotalCount, adMap, referrers };
  };

  const readRedeemChannels = (hasViaCode: boolean) => {
    const codeConds: unknown[] = [];
    if (siteCond != null) codeConds.push(eq(redeemCodes.site_id, siteCond));
    if (sinceDate) codeConds.push(gte(redeemCodes.created_at, sinceDate));
    codeConds.push(lt(redeemCodes.created_at, untilDate));
    const codeUseSite = siteCond === null ? sql`1=1` : sql`t.site_id = ${siteCond}`;
    const redeemChannelsRaw = db
      .select({
        channel: sql<string>`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`,
        totalCodes: count(redeemCodes.id),
        redeemedCodes: sql<number>`COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM download_tickets t WHERE t.code_id = ${redeemCodes.id} AND ${codeUseSite} AND t.created_at < ${Math.floor(untilDate.getTime() / 1000)}) THEN 1 ELSE 0 END), 0)`,
        totalUses: sql<number>`COALESCE(SUM((SELECT COUNT(*) FROM download_tickets t WHERE t.code_id = ${redeemCodes.id} AND ${codeUseSite} AND t.created_at < ${Math.floor(untilDate.getTime() / 1000)})), 0)`,
      })
      .from(redeemCodes)
      .leftJoin(redeemBatches, eq(redeemCodes.batch_id, redeemBatches.id))
      .where(whereOf(codeConds))
      .groupBy(sql`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`)
      .all();

    const channelBytesRows =
      hasViaCode && redeemChannelsRaw.length > 0
        ? db
            .select({
              channel: sql<string>`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`,
              bytesSent: sql<number>`COALESCE(SUM(${downloadSessions.bytes_sent}), 0)`,
            })
            .from(downloadSessions)
            .innerJoin(redeemCodes, eq(downloadSessions.code_id, redeemCodes.id))
            .leftJoin(redeemBatches, eq(redeemCodes.batch_id, redeemBatches.id))
            .where(whereOf([sessionWhere, ...codeConds]))
            .groupBy(sql`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`)
            .all()
        : [];
    const channelBytesMap = new Map(
      channelBytesRows.map((r) => [r.channel, Number(r.bytesSent) || 0]),
    );

    return redeemChannelsRaw.map((r) => {
      const totalCodes = Number(r.totalCodes) || 0;
      const redeemedCodes = Number(r.redeemedCodes) || 0;
      const bytesSent = channelBytesMap.get(r.channel) ?? 0;
      return {
        channel: r.channel,
        totalCodes,
        redeemedCodes,
        totalUses: Number(r.totalUses) || 0,
        redeemRate: totalCodes > 0 ? redeemedCodes / totalCodes : 0,
        bytesSent,
        avgBytesPerRedeemed: redeemedCodes > 0 ? Math.round(bytesSent / redeemedCodes) : 0,
      };
    });
  };

  const readAccounts = () =>
    db
      .select({
        total: count(),
        subscribed: count(members.subscribed_at),
        bound: sql<number>`COUNT(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM redeem_codes c WHERE c.member_id = members.id AND c.site_id = members.site_id
    ))`,
      })
      .from(members)
      .where(siteCond == null ? undefined : eq(members.site_id, siteCond))
      .get()!;

  const assemble = (
    traffic: ReturnType<typeof readTrafficStats>,
    summary: ReturnType<typeof readSessionSummary>,
    dims: ReturnType<typeof readCoreDimensions>,
    trendAndCountries: ReturnType<typeof readTrendAndCountries>,
    geoAndAssets: ReturnType<typeof readGeoAndAssets>,
    adsAndReferrers: ReturnType<typeof readAdsAndReferrers>,
    redeemChannels: ReturnType<typeof readRedeemChannels>,
    conversions: ReturnType<typeof readConversionStats>,
    accounts: ReturnType<typeof readAccounts>,
  ) => ({
    scope: {
      from: sinceDate?.toISOString() ?? null,
      to: untilDate.toISOString(),
      timezone: range.timezone,
      siteId: siteCond,
      range: range.range,
    },
    conversions,
    accounts,
    siteRanking: traffic.siteRanking,
    downloads: {
      ...traffic.downloads,
      uniqueVisitors: summary.uv,
    },
    outcomes: dims.outcomes,
    resume: { total: summary.total, resumed: summary.resumed },
    redeem: { total: summary.total, viaCode: summary.viaCode },
    redeemChannels,
    freeDirect: {
      ...traffic.freeDirect,
      ...conversions.freeDirect,
    },
    deviceTypes: dims.deviceTypes,
    countries: trendAndCountries.countries,
    cities: geoAndAssets.cities,
    asnOrgs: geoAndAssets.asnOrgs,
    referrers: adsAndReferrers.referrers,
    trend: trendAndCountries.trend,
    ads: {
      total: adsAndReferrers.adTotalCount,
      views: adsAndReferrers.adMap['rendered'] ?? 0,
      clicks: adsAndReferrers.adMap['click'] ?? 0,
      viewable: adsAndReferrers.adMap['viewable'] ?? 0,
      rendered: adsAndReferrers.adMap['rendered'] ?? 0,
    },
    redirects: traffic.redirects,
    redeems: traffic.redeems,
    redirectChannels: traffic.channels.map(({ channel, count: n }) => ({ channel, count: n })),
    cacheModes: dims.cacheModes,
    hitRate: {
      total: summary.total,
      hits: summary.hits,
    },
    topAssets: geoAndAssets.topAssets,
  });

  return {
    readTraffic: () => readTrafficStats(db, range),
    readSessionSummary,
    readCoreDimensions,
    readTrendAndCountries,
    readGeoAndAssets,
    readAdsAndReferrers,
    readRedeemChannels,
    readConversions: () => readConversionStats(db, range),
    readAccounts,
    assemble,
  };
}

/**
 * 同步快照版本（供测试与需要严格一致性快照的调用方使用）。
 */
function readStatsSnapshot(db: Db, range: StatsRange) {
  const q = buildStatsQueries(db, range);
  const traffic = q.readTraffic();
  const summary = q.readSessionSummary();
  const dims = q.readCoreDimensions(summary.total > 0);
  const trendAndCountries = q.readTrendAndCountries(summary.total > 0);
  const geoAndAssets = q.readGeoAndAssets(summary);
  const adsAndReferrers = q.readAdsAndReferrers();
  const redeemChannels = q.readRedeemChannels(summary.viaCode > 0);
  const conversions = q.readConversions();
  const accounts = q.readAccounts();
  return q.assemble(
    traffic,
    summary,
    dims,
    trendAndCountries,
    geoAndAssets,
    adsAndReferrers,
    redeemChannels,
    conversions,
    accounts,
  );
}

export function readStats(db: Db, range: StatsRange) {
  return db.transaction((tx) => readStatsSnapshot(tx, range));
}

/**
 * 分片让出事件循环的异步统计读取（供 GET /api/stats 使用）：
 * 避免大数据量下长同步事务持续独占主线程，阻塞并发的普通列表接口。
 */
export async function readStatsAsync(db: Db, range: StatsRange) {
  const q = buildStatsQueries(db, range);
  const traffic = q.readTraffic();
  await yieldEventLoop();
  const summary = q.readSessionSummary();
  await yieldEventLoop();
  const dims = q.readCoreDimensions(summary.total > 0);
  await yieldEventLoop();
  const trendAndCountries = q.readTrendAndCountries(summary.total > 0);
  await yieldEventLoop();
  const geoAndAssets = q.readGeoAndAssets(summary);
  await yieldEventLoop();
  const adsAndReferrers = q.readAdsAndReferrers();
  const redeemChannels = q.readRedeemChannels(summary.viaCode > 0);
  await yieldEventLoop();
  const conversions = q.readConversions();
  const accounts = q.readAccounts();
  return q.assemble(
    traffic,
    summary,
    dims,
    trendAndCountries,
    geoAndAssets,
    adsAndReferrers,
    redeemChannels,
    conversions,
    accounts,
  );
}
