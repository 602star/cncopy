import {
  adEvents,
  and,
  count,
  desc,
  downloadEvents,
  downloadSessions,
  eq,
  freeQuotaGrants,
  gte,
  lt,
  type Db,
  isNotNull,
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

/**
 * GET /api/stats?range=today|7d|30d|all|custom&from=ISO&site_id=
 * 聚合下载/广告/渠道分布指标。
 */
function readStatsSnapshot(db: Db, range: StatsRange) {
  const { from: sinceDate, to: untilDate, siteId: siteCond } = range;
  const sessionWhere = whereOf([
    sinceDate ? gte(downloadSessions.created_at, sinceDate) : undefined,
    lt(downloadSessions.created_at, untilDate),
    siteCond != null ? eq(downloadSessions.site_id, siteCond) : undefined,
  ]);

  const eventWhere = whereOf([
    sinceDate ? gte(downloadEvents.created_at, sinceDate) : undefined,
    lt(downloadEvents.created_at, untilDate),
    siteCond != null ? eq(downloadEvents.site_id, siteCond) : undefined,
  ]);

  const adWhere = whereOf([
    sinceDate ? gte(adEvents.created_at, sinceDate) : undefined,
    lt(adEvents.created_at, untilDate),
    siteCond != null ? eq(adEvents.site_id, siteCond) : undefined,
  ]);

  // 下载总览
  const [dlTotal] = db.select({ count: count() }).from(downloadSessions).where(sessionWhere).all();
  const [dlCompleted] = db
    .select({ count: count() })
    .from(downloadSessions)
    .where(whereOf([sessionWhere, eq(downloadSessions.outcome, 'success')]))
    .all();
  const [bytesRow] = db
    .select({
      sent: sql<number>`COALESCE(SUM(bytes_sent), 0)`,
      origin: sql<number>`COALESCE(SUM(origin_bytes), 0)`,
      cacheHit: sql<number>`COALESCE(SUM(cache_hit_bytes), 0)`,
    })
    .from(downloadSessions)
    .where(sessionWhere)
    .all();

  // 独立访客(UV):COUNT(DISTINCT ip_hash) 自动忽略 NULL,无需额外过滤。
  const [uvRow] = db
    .select({ uv: sql<number>`COUNT(DISTINCT ip_hash)` })
    .from(downloadSessions)
    .where(sessionWhere)
    .all();

  // 每日趋势
  const trend = db
    .select({
      date: sql<string>`DATE(created_at, 'unixepoch', '+8 hours')`,
      count: count(),
    })
    .from(downloadSessions)
    .where(sessionWhere)
    .groupBy(sql`DATE(created_at, 'unixepoch', '+8 hours')`)
    .orderBy(sql`DATE(created_at, 'unixepoch', '+8 hours')`)
    .all();

  // 广告
  const [adTotal] = db.select({ count: count() }).from(adEvents).where(adWhere).all();
  const adByType = db
    .select({ event_type: adEvents.event_type, count: count() })
    .from(adEvents)
    .where(adWhere)
    .groupBy(adEvents.event_type)
    .all();
  const adMap = Object.fromEntries(adByType.map((r) => [r.event_type, r.count]));

  // 渠道分布(重定向渠道)
  const redirectChannels = db
    .select({ channel: downloadEvents.channel, count: count() })
    .from(downloadEvents)
    .where(eventWhere)
    .groupBy(downloadEvents.channel)
    .all();

  // 缓存模式(直链)
  const cacheModes = db
    .select({ cache_mode: downloadSessions.cache_mode, count: count() })
    .from(downloadSessions)
    .where(sessionWhere)
    .groupBy(downloadSessions.cache_mode)
    .all();

  // 命中率
  const [hitRow] = db
    .select({
      total: sql<number>`COUNT(*)`,
      hits: sql<number>`SUM(CASE WHEN cache_mode = 'HIT' THEN 1 ELSE 0 END)`,
    })
    .from(downloadSessions)
    .where(sessionWhere)
    .all();

  // 下载结果分布(success / CLIENT_ABORT / UPSTREAM_ERROR / DIGEST_FAIL / WAITER_TIMEOUT)
  const outcomes = db
    .select({ outcome: downloadSessions.outcome, count: count() })
    .from(downloadSessions)
    .where(sessionWhere)
    .groupBy(downloadSessions.outcome)
    .all();

  // 断点续传使用率(range_count > 0 的会话占比)
  const [resumeRow] = db
    .select({
      total: sql<number>`COUNT(*)`,
      resumed: sql<number>`SUM(CASE WHEN range_count > 0 THEN 1 ELSE 0 END)`,
    })
    .from(downloadSessions)
    .where(sessionWhere)
    .all();

  // 兑换码下载转化(code_id 非空的会话占比)
  const [redeemRow] = db
    .select({
      total: sql<number>`COUNT(*)`,
      viaCode: sql<number>`SUM(CASE WHEN code_id IS NOT NULL THEN 1 ELSE 0 END)`,
    })
    .from(downloadSessions)
    .where(sessionWhere)
    .all();

  // 设备/客户端类型分布(user_agent_class)
  const deviceTypes = db
    .select({ user_agent_class: downloadSessions.user_agent_class, count: count() })
    .from(downloadSessions)
    .where(sessionWhere)
    .groupBy(downloadSessions.user_agent_class)
    .all();

  // 国家/地区分布(country,GeoIP 未配置时为空)
  const countries = db
    .select({ country: downloadSessions.country, count: count() })
    .from(downloadSessions)
    .where(sessionWhere)
    .groupBy(downloadSessions.country)
    .all();

  // 城市分布(city,GeoIP City 库未配置时为空);长尾维度,取 Top 20。
  const cities = db
    .select({ city: downloadSessions.city, count: count() })
    .from(downloadSessions)
    .where(whereOf([sessionWhere, isNotNull(downloadSessions.city)]))
    .groupBy(downloadSessions.city)
    .orderBy(desc(sql`COUNT(*)`))
    .limit(20)
    .all();

  // 运营商/ASN 分布(asn_org,GeoIP ASN 库未配置时为空);长尾维度,取 Top 20。
  const asnOrgs = db
    .select({ asn_org: downloadSessions.asn_org, count: count() })
    .from(downloadSessions)
    .where(whereOf([sessionWhere, isNotNull(downloadSessions.asn_org)]))
    .groupBy(downloadSessions.asn_org)
    .orderBy(desc(sql`COUNT(*)`))
    .limit(20)
    .all();

  // 来源页面（保留路径，便于观察教程归因）
  const referrers = db
    .select({ referrer: downloadEvents.referrer, count: count() })
    .from(downloadEvents)
    .where(eventWhere)
    .groupBy(downloadEvents.referrer)
    .all();

  // Top-N 资产（按下载会话聚合，关联资产名）
  const topAssets = db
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
    .all();

  // 兑换码销售渠道 ROI（按 redeem_batches.sales_channel 聚合核销率与单码消耗流量）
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

  const channelBytesRows = db
    .select({
      channel: sql<string>`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`,
      bytesSent: sql<number>`COALESCE(SUM(${downloadSessions.bytes_sent}), 0)`,
    })
    .from(downloadSessions)
    .innerJoin(redeemCodes, eq(downloadSessions.code_id, redeemCodes.id))
    .leftJoin(redeemBatches, eq(redeemCodes.batch_id, redeemBatches.id))
    .where(whereOf([sessionWhere, ...codeConds]))
    .groupBy(sql`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`)
    .all();
  const channelBytesMap = new Map(
    channelBytesRows.map((r) => [r.channel, Number(r.bytesSent) || 0]),
  );

  const redeemChannels = redeemChannelsRaw.map((r) => {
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

  // 访客免费高速直链转化概览
  const grantConds: unknown[] = [];
  if (siteCond != null) grantConds.push(eq(freeQuotaGrants.site_id, siteCond));
  if (sinceDate) grantConds.push(gte(freeQuotaGrants.created_at, sinceDate));
  grantConds.push(lt(freeQuotaGrants.created_at, untilDate));
  const [freeGrantRow] = db
    .select({
      grants: sql<number>`COUNT(DISTINCT ${freeQuotaGrants.ticket_id})`,
      uniqueVisitors: sql<number>`COUNT(DISTINCT ${freeQuotaGrants.visitor_id_hash})`,
    })
    .from(freeQuotaGrants)
    .where(whereOf(grantConds))
    .all();

  const conversions = readConversionStats(db, range);
  return {
    scope: {
      from: sinceDate?.toISOString() ?? null,
      to: untilDate.toISOString(),
      timezone: range.timezone,
      siteId: siteCond,
      range: range.range,
    },
    conversions,
    downloads: {
      total: dlTotal?.count ?? 0,
      completed: dlCompleted?.count ?? 0,
      bytesSent: bytesRow?.sent ?? 0,
      originBytes: bytesRow?.origin ?? 0,
      cacheHitBytes: bytesRow?.cacheHit ?? 0,
      uniqueVisitors: uvRow?.uv ?? 0,
    },
    outcomes,
    resume: { total: resumeRow?.total ?? 0, resumed: resumeRow?.resumed ?? 0 },
    redeem: { total: redeemRow?.total ?? 0, viaCode: redeemRow?.viaCode ?? 0 },
    redeemChannels,
    freeDirect: {
      grants: freeGrantRow?.grants ?? 0,
      uniqueVisitors: freeGrantRow?.uniqueVisitors ?? 0,
      ...conversions.freeDirect,
    },
    deviceTypes,
    countries,
    cities,
    asnOrgs,
    referrers,
    trend,
    ads: {
      total: adTotal?.count ?? 0,
      // 曝光 = rendered。广告事件只有 rendered / viewable / click 三种写入类型,
      // 不存在独立的 `view` 事件,故原先取 adMap['view'] 恒为 0。
      // 语义上「曝光(impression)」即广告被渲染出来,与 Dashboard 的
      // 「广告展示」(apps/admin/app/api/dashboard/route.ts)取 rendered 口径一致。
      views: adMap['rendered'] ?? 0,
      clicks: adMap['click'] ?? 0,
      viewable: adMap['viewable'] ?? 0,
      rendered: adMap['rendered'] ?? 0,
    },
    redirectChannels,
    cacheModes,
    hitRate: {
      total: hitRow?.total ?? 0,
      hits: hitRow?.hits ?? 0,
    },
    topAssets,
  };
}

export function readStats(db: Db, range: StatsRange) {
  return db.transaction((tx) => readStatsSnapshot(tx, range));
}
