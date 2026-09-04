import {
  and,
  count,
  desc,
  downloadEvents,
  downloadSessions,
  eq,
  gte,
  like,
  lte,
  or,
  sites,
} from '@cncopy/db';
import type { Db } from '@cncopy/db';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

function parseDateParam(url: URL, key: string): Date | undefined {
  const raw = url.searchParams.get(key);
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : fallback;
}

/**
 * GET /api/access-logs?type=download|redirect&site_id=&outcome=&channel=&query=&from=&to=&page=&pageSize=
 * 访问日志（对标 nginx access log）：逐条明细，而非聚合统计。
 *   - type=download ：download_sessions（下载会话，含 IP 色块 / 国家 / 城市 / 运营商 / 设备 / 字节 / 缓存 / 结果）
 *   - type=redirect ：download_events（跳转 / 点击 / 兑换事件，含渠道 / 国家 / referrer）
 * 数据即统计原始数据，故只提供读取，不提供清理入口（清理会破坏统计口径）。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const type = url.searchParams.get('type') === 'redirect' ? 'redirect' : 'download';
    const page = parsePositiveInt(url.searchParams.get('page'), 1, 100000);
    const pageSize = parsePositiveInt(url.searchParams.get('pageSize'), 20, 200);
    const siteIdRaw = url.searchParams.get('site_id');
    const siteId = siteIdRaw && Number.isInteger(Number(siteIdRaw)) ? Number(siteIdRaw) : null;
    const query = (url.searchParams.get('query') ?? '').trim() || undefined;

    const from = parseDateParam(url, 'from');
    const to = parseDateParam(url, 'to');
    if (from && to && from.getTime() > to.getTime()) {
      return err('validation_failed', 400, { message: 'from 不能晚于 to' });
    }

    if (type === 'redirect') {
      return ok(await listRedirects(db, { page, pageSize, siteId, query, from, to }));
    }
    return ok(await listDownloads(db, { page, pageSize, siteId, query, from, to }));
  },
});

interface CommonInput {
  page: number;
  pageSize: number;
  siteId: number | null;
  query?: string;
  from?: Date;
  to?: Date;
}

async function listDownloads(db: Db, input: CommonInput) {
  const { page, pageSize, siteId, query, from, to } = input;

  const conditions = [];
  if (siteId != null) conditions.push(eq(downloadSessions.site_id, siteId));
  if (from) conditions.push(gte(downloadSessions.created_at, from));
  if (to) conditions.push(lte(downloadSessions.created_at, to));
  if (query) {
    conditions.push(
      or(
        like(downloadSessions.country, `%${query}%`),
        like(downloadSessions.city, `%${query}%`),
        like(downloadSessions.asn_org, `%${query}%`),
        like(downloadSessions.user_agent_class, `%${query}%`),
      ),
    );
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRow] = await db
    .select({ total: count() })
    .from(downloadSessions)
    .innerJoin(sites, eq(downloadSessions.site_id, sites.id))
    .where(where);
  const total = totalRow?.total ?? 0;

  const rows = await db
    .select({
      id: downloadSessions.id,
      site_id: downloadSessions.site_id,
      domain: sites.domain,
      name_zh: sites.name_zh,
      asset_id: downloadSessions.asset_id,
      started_at: downloadSessions.started_at,
      completed_at: downloadSessions.completed_at,
      outcome: downloadSessions.outcome,
      ip_hash: downloadSessions.ip_hash,
      country: downloadSessions.country,
      city: downloadSessions.city,
      asn_org: downloadSessions.asn_org,
      user_agent_class: downloadSessions.user_agent_class,
      cache_mode: downloadSessions.cache_mode,
      bytes_sent: downloadSessions.bytes_sent,
      origin_bytes: downloadSessions.origin_bytes,
      cache_hit_bytes: downloadSessions.cache_hit_bytes,
      request_count: downloadSessions.request_count,
      range_count: downloadSessions.range_count,
      created_at: downloadSessions.created_at,
    })
    .from(downloadSessions)
    .innerJoin(sites, eq(downloadSessions.site_id, sites.id))
    .where(where)
    .orderBy(desc(downloadSessions.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { type: 'download', logs: rows, total, page, pageSize };
}

async function listRedirects(db: Db, input: CommonInput) {
  const { page, pageSize, siteId, query, from, to } = input;

  const conditions = [];
  if (siteId != null) conditions.push(eq(downloadEvents.site_id, siteId));
  if (from) conditions.push(gte(downloadEvents.created_at, from));
  if (to) conditions.push(lte(downloadEvents.created_at, to));
  if (query) {
    conditions.push(
      or(
        like(downloadEvents.channel, `%${query}%`),
        like(downloadEvents.referrer, `%${query}%`),
        like(downloadEvents.country, `%${query}%`),
      ),
    );
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRow] = await db
    .select({ total: count() })
    .from(downloadEvents)
    .innerJoin(sites, eq(downloadEvents.site_id, sites.id))
    .where(where);
  const total = totalRow?.total ?? 0;

  const rows = await db
    .select({
      id: downloadEvents.id,
      site_id: downloadEvents.site_id,
      domain: sites.domain,
      name_zh: sites.name_zh,
      channel: downloadEvents.channel,
      ip_hash: downloadEvents.ip_hash,
      country: downloadEvents.country,
      referrer: downloadEvents.referrer,
      bytes_sent: downloadEvents.bytes_sent,
      cache_status: downloadEvents.cache_status,
      created_at: downloadEvents.created_at,
    })
    .from(downloadEvents)
    .innerJoin(sites, eq(downloadEvents.site_id, sites.id))
    .where(where)
    .orderBy(desc(downloadEvents.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { type: 'redirect', logs: rows, total, page, pageSize };
}
