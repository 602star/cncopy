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
  isNotNull,
  redeemBatches,
  redeemCodes,
  releaseAssets,
  sql,
} from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

function fromTs(range: string, customFrom?: string | null): number | null {
  const now = Date.now() / 1000;
  switch (range) {
    case 'today': {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      return Math.floor(d.getTime() / 1000);
    }
    case '7d':
      return Math.floor(now - 7 * 86400);
    case '30d':
      return Math.floor(now - 30 * 86400);
    case 'custom': {
      if (!customFrom) return null;
      const t = new Date(customFrom).getTime();
      return Number.isNaN(t) ? null : Math.floor(t / 1000);
    }
    default:
      return null; // all
  }
}

function whereOf(conds: unknown[]): any {
  const c = conds.filter((x) => x != null);
  if (c.length === 0) return undefined;
  return and(...(c as any));
}

/**
 * GET /api/stats?range=today|7d|30d|all|custom&from=ISO&site_id=
 * 聚合下载/广告/渠道分布指标。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const range = url.searchParams.get('range') ?? '7d';
    const customFrom = url.searchParams.get('from');
    const siteIdRaw = url.searchParams.get('site_id');

    const since = fromTs(range, customFrom);
    const sinceDate = since ? new Date(since * 1000) : null;
    const siteCond = siteIdRaw && Number.isInteger(Number(siteIdRaw)) ? Number(siteIdRaw) : null;

    const sessionWhere = whereOf([
      sinceDate ? gte(downloadSessions.created_at, sinceDate) : undefined,
      siteCond != null ? eq(downloadSessions.site_id, siteCond) : undefined,
    ]);

    const eventWhere = whereOf([
      sinceDate ? gte(downloadEvents.created_at, sinceDate) : undefined,
      siteCond != null ? eq(downloadEvents.site_id, siteCond) : undefined,
    ]);

    const adWhere = whereOf([sinceDate ? gte(adEvents.created_at, sinceDate) : undefined]);

    // 下载总览
    const [dlTotal] = await db.select({ count: count() }).from(downloadSessions).where(sessionWhere);
    const [dlCompleted] = await db
      .select({ count: count() })
      .from(downloadSessions)
      .where(whereOf([sessionWhere, eq(downloadSessions.outcome, 'success')]));
    const [bytesRow] = await db
      .select({
        sent: sql<number>`COALESCE(SUM(bytes_sent), 0)`,
        origin: sql<number>`COALESCE(SUM(origin_bytes), 0)`,
        cacheHit: sql<number>`COALESCE(SUM(cache_hit_bytes), 0)`,
      })
      .from(downloadSessions)
      .where(sessionWhere);

    // 独立访客(UV):COUNT(DISTINCT ip_hash) 自动忽略 NULL,无需额外过滤。
    const [uvRow] = await db
      .select({ uv: sql<number>`COUNT(DISTINCT ip_hash)` })
      .from(downloadSessions)
      .where(sessionWhere);

    // 每日趋势
    const trend = await db
      .select({
        date: sql<string>`DATE(datetime(created_at, 'unixepoch'))`,
        count: count(),
      })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(sql`DATE(datetime(created_at, 'unixepoch'))`)
      .orderBy(sql`DATE(datetime(created_at, 'unixepoch'))`);

    // 广告
    const [adTotal] = await db.select({ count: count() }).from(adEvents).where(adWhere);
    const adByType = await db
      .select({ event_type: adEvents.event_type, count: count() })
      .from(adEvents)
      .where(adWhere)
      .groupBy(adEvents.event_type);
    const adMap = Object.fromEntries(adByType.map((r) => [r.event_type, r.count]));

    // 渠道分布(重定向渠道)
    const redirectChannels = await db
      .select({ channel: downloadEvents.channel, count: count() })
      .from(downloadEvents)
      .where(eventWhere)
      .groupBy(downloadEvents.channel);

    // 缓存模式(直链)
    const cacheModes = await db
      .select({ cache_mode: downloadSessions.cache_mode, count: count() })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(downloadSessions.cache_mode);

    // 命中率
    const [hitRow] = await db
      .select({
        total: sql<number>`COUNT(*)`,
        hits: sql<number>`SUM(CASE WHEN cache_mode = 'HIT' THEN 1 ELSE 0 END)`,
      })
      .from(downloadSessions)
      .where(sessionWhere);

    // 下载结果分布(success / CLIENT_ABORT / UPSTREAM_ERROR / DIGEST_FAIL / WAITER_TIMEOUT)
    const outcomes = await db
      .select({ outcome: downloadSessions.outcome, count: count() })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(downloadSessions.outcome);

    // 断点续传使用率(range_count > 0 的会话占比)
    const [resumeRow] = await db
      .select({
        total: sql<number>`COUNT(*)`,
        resumed: sql<number>`SUM(CASE WHEN range_count > 0 THEN 1 ELSE 0 END)`,
      })
      .from(downloadSessions)
      .where(sessionWhere);

    // 兑换码下载转化(code_id 非空的会话占比)
    const [redeemRow] = await db
      .select({
        total: sql<number>`COUNT(*)`,
        viaCode: sql<number>`SUM(CASE WHEN code_id IS NOT NULL THEN 1 ELSE 0 END)`,
      })
      .from(downloadSessions)
      .where(sessionWhere);

    // 设备/客户端类型分布(user_agent_class)
    const deviceTypes = await db
      .select({ user_agent_class: downloadSessions.user_agent_class, count: count() })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(downloadSessions.user_agent_class);

    // 国家/地区分布(country,GeoIP 未配置时为空)
    const countries = await db
      .select({ country: downloadSessions.country, count: count() })
      .from(downloadSessions)
      .where(sessionWhere)
      .groupBy(downloadSessions.country);

    // 城市分布(city,GeoIP City 库未配置时为空);长尾维度,取 Top 20。
    const cities = await db
      .select({ city: downloadSessions.city, count: count() })
      .from(downloadSessions)
      .where(whereOf([sessionWhere, isNotNull(downloadSessions.city)]))
      .groupBy(downloadSessions.city)
      .orderBy(desc(sql`COUNT(*)`))
      .limit(20);

    // 运营商/ASN 分布(asn_org,GeoIP ASN 库未配置时为空);长尾维度,取 Top 20。
    const asnOrgs = await db
      .select({ asn_org: downloadSessions.asn_org, count: count() })
      .from(downloadSessions)
      .where(whereOf([sessionWhere, isNotNull(downloadSessions.asn_org)]))
      .groupBy(downloadSessions.asn_org)
      .orderBy(desc(sql`COUNT(*)`))
      .limit(20);

    // 来源 referrer(仅 hostname)
    const referrers = await db
      .select({ referrer: downloadEvents.referrer, count: count() })
      .from(downloadEvents)
      .where(eventWhere)
      .groupBy(downloadEvents.referrer);

    // Top-N 资产（按下载会话聚合，关联资产名）
    const topAssets = await db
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
      .limit(10);

    // 兑换码销售渠道 ROI（按 redeem_batches.sales_channel 聚合核销率与单码消耗流量）
    const codeConds: unknown[] = [];
    if (siteCond) codeConds.push(eq(redeemCodes.site_id, siteCond));
    const redeemChannelsRaw = await db
      .select({
        channel: sql<string>`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`,
        totalCodes: count(redeemCodes.id),
        redeemedCodes: sql<number>`COALESCE(SUM(CASE WHEN ${redeemCodes.used_count} > 0 THEN 1 ELSE 0 END), 0)`,
        totalUses: sql<number>`COALESCE(SUM(${redeemCodes.used_count}), 0)`,
      })
      .from(redeemCodes)
      .leftJoin(redeemBatches, eq(redeemCodes.batch_id, redeemBatches.id))
      .where(whereOf(codeConds))
      .groupBy(sql`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`);

    const channelBytesRows = await db
      .select({
        channel: sql<string>`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`,
        bytesSent: sql<number>`COALESCE(SUM(${downloadSessions.bytes_sent}), 0)`,
      })
      .from(downloadSessions)
      .innerJoin(redeemCodes, eq(downloadSessions.code_id, redeemCodes.id))
      .leftJoin(redeemBatches, eq(redeemCodes.batch_id, redeemBatches.id))
      .where(sessionWhere)
      .groupBy(sql`COALESCE(NULLIF(${redeemBatches.sales_channel}, ''), '未标注渠道')`);
    const channelBytesMap = new Map(channelBytesRows.map((r) => [r.channel, Number(r.bytesSent) || 0]));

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
    if (siteCond) grantConds.push(eq(freeQuotaGrants.site_id, siteCond));
    if (sinceDate) grantConds.push(gte(freeQuotaGrants.created_at, sinceDate));
    const [freeGrantRow] = await db
      .select({
        grants: count(),
        uniqueVisitors: sql<number>`COUNT(DISTINCT ${freeQuotaGrants.visitor_id_hash})`,
      })
      .from(freeQuotaGrants)
      .where(whereOf(grantConds));

    return ok({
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
    });
  },
});
