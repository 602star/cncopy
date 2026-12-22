/**
 * 全站页面访问分析（page_views）存储、UA/来源解析与聚合查询。
 *
 * - 优先写入独立 analytics.db（`analytics.page_views`），未挂载时回退 main；
 * - 自建表（CREATE TABLE IF NOT EXISTS），零迁移门槛；
 * - 支持 PV/UV/会话/活跃人数、上期对比、趋势分桶、来源与搜索引擎、地区、设备/浏览器/系统、
 *   新老访客、跳出率、热门页面、着陆页、多站点排行与明细日志分页。
 */
import type Database from 'better-sqlite3';

export type TrafficSourceType = 'direct' | 'internal' | 'search' | 'external';
export type DeviceType = 'desktop' | 'mobile' | 'tablet';

export interface PageViewInsert {
  siteId: number;
  path: string;
  visitorId: string;
  sessionId: string;
  isNewVisitor: boolean;
  isMember: boolean;
  isSessionEntry: boolean;
  sourceType: TrafficSourceType;
  searchEngine: string | null;
  referrerHost: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  country: string | null;
  city: string | null;
  device: DeviceType;
  browser: string;
  os: string;
  ip: string | null;
  createdAtSec?: number;
}

const BOT_UA_RE =
  /bot|crawler|spider|slurp|bingpreview|mediapartners|adsbot|facebookexternalhit|bytespider|gptbot|claudebot|anthropic|semrush|ahrefs|mj12bot|dotbot|petalbot|yandex|baiduspider|sogou|360spider|shenma|headlesschrome|lighthouse|pingdom|uptimerobot|curl\/|wget\/|python-requests|go-http-client|axios\//i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return true;
  return BOT_UA_RE.test(ua);
}

export function parseUserAgent(ua: string | null | undefined): {
  device: DeviceType;
  browser: string;
  os: string;
} {
  const s = ua ?? '';
  let device: DeviceType = 'desktop';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(s)) {
    device = 'tablet';
  } else if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini|micromessenger/i.test(s)) {
    device = 'mobile';
  }

  let browser = 'Other';
  if (/MicroMessenger/i.test(s)) browser = '微信';
  else if (/EdgA?|EdgiOS/i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Firefox|FxiOS/i.test(s)) browser = 'Firefox';
  else if (/QQBrowser/i.test(s)) browser = 'QQ 浏览器';
  else if (/UCBrowser/i.test(s)) browser = 'UC 浏览器';
  else if (/Quark/i.test(s)) browser = '夸克';
  else if (/Chrome|CriOS/i.test(s)) browser = 'Chrome';
  else if (/Safari/i.test(s)) browser = 'Safari';

  let os = 'Other';
  if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/HarmonyOS/i.test(s)) os = 'HarmonyOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  return { device, browser, os };
}

const SEARCH_ENGINES: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /(^|\.)baidu\.com$/i, name: '百度' },
  { pattern: /(^|\.)google\.[a-z.]+$/i, name: 'Google' },
  { pattern: /(^|\.)bing\.com$/i, name: 'Bing' },
  { pattern: /(^|\.)so\.com$/i, name: '360 搜索' },
  { pattern: /(^|\.)sogou\.com$/i, name: '搜狗' },
  { pattern: /(^|\.)sm\.cn$/i, name: '神马' },
  { pattern: /(^|\.)duckduckgo\.com$/i, name: 'DuckDuckGo' },
  { pattern: /(^|\.)yandex\.[a-z.]+$/i, name: 'Yandex' },
  { pattern: /(^|\.)yahoo\.com$/i, name: 'Yahoo' },
];

export function parseTrafficSource(
  referrer: string | null | undefined,
  siteHost: string | null | undefined,
): {
  sourceType: TrafficSourceType;
  searchEngine: string | null;
  referrerHost: string | null;
} {
  const raw = (referrer ?? '').trim();
  if (!raw) return { sourceType: 'direct', searchEngine: null, referrerHost: null };
  let host = '';
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    return { sourceType: 'direct', searchEngine: null, referrerHost: null };
  }
  if (!host) return { sourceType: 'direct', searchEngine: null, referrerHost: null };

  const currentHost = (siteHost ?? '').toLowerCase().replace(/:\d+$/, '');
  if (currentHost && (host === currentHost || host.endsWith(`.${currentHost}`))) {
    return { sourceType: 'internal', searchEngine: null, referrerHost: host };
  }
  for (const se of SEARCH_ENGINES) {
    if (se.pattern.test(host)) {
      return { sourceType: 'search', searchEngine: se.name, referrerHost: host };
    }
  }
  return { sourceType: 'external', searchEngine: null, referrerHost: host };
}

const initializedDbs = new WeakSet<Database.Database>();
const lastPruneAtByDb = new WeakMap<Database.Database, number>();
const PRUNE_COOLDOWN_MS = 60 * 60 * 1000;

function hasAnalyticsAttached(db: Database.Database): boolean {
  try {
    const rows = db.pragma('database_list') as Array<{ name: string }>;
    return rows.some((r) => r.name === 'analytics');
  } catch {
    return false;
  }
}

function tableRef(db: Database.Database): { full: string; schema: string } {
  if (hasAnalyticsAttached(db)) return { full: 'analytics.page_views', schema: 'analytics.' };
  return { full: 'page_views', schema: '' };
}

export function ensurePageViewsTable(db: Database.Database): string {
  const { full, schema } = tableRef(db);
  if (initializedDbs.has(db)) return full;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${full} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL,
      path TEXT NOT NULL,
      visitor_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      is_new_visitor INTEGER NOT NULL DEFAULT 0,
      is_member INTEGER NOT NULL DEFAULT 0,
      is_session_entry INTEGER NOT NULL DEFAULT 0,
      source_type TEXT NOT NULL DEFAULT 'direct',
      search_engine TEXT,
      referrer_host TEXT,
      utm_source TEXT,
      utm_campaign TEXT,
      country TEXT,
      city TEXT,
      device TEXT NOT NULL DEFAULT 'desktop',
      browser TEXT NOT NULL DEFAULT 'Other',
      os TEXT NOT NULL DEFAULT 'Other',
      ip TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ${schema}page_views_site_time_idx ON page_views (site_id, created_at);
    CREATE INDEX IF NOT EXISTS ${schema}page_views_time_idx ON page_views (created_at);
    CREATE INDEX IF NOT EXISTS ${schema}page_views_session_idx ON page_views (session_id);
  `);
  initializedDbs.add(db);
  return full;
}

export function recordPageViewsBatch(
  db: Database.Database,
  rows: PageViewInsert[],
  retentionDays = 90,
): void {
  if (rows.length === 0) return;
  const full = ensurePageViewsTable(db);
  const nowSec = Math.floor(Date.now() / 1000);
  const insert = db.prepare(
    `INSERT INTO ${full} (
       site_id, path, visitor_id, session_id, is_new_visitor, is_member, is_session_entry,
       source_type, search_engine, referrer_host, utm_source, utm_campaign,
       country, city, device, browser, os, ip, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const runBatch = db.transaction((items: PageViewInsert[]) => {
    for (const r of items) {
      insert.run(
        r.siteId,
        r.path.slice(0, 512),
        r.visitorId,
        r.sessionId,
        r.isNewVisitor ? 1 : 0,
        r.isMember ? 1 : 0,
        r.isSessionEntry ? 1 : 0,
        r.sourceType,
        r.searchEngine,
        r.referrerHost,
        r.utmSource ? r.utmSource.slice(0, 128) : null,
        r.utmCampaign ? r.utmCampaign.slice(0, 128) : null,
        r.country,
        r.city,
        r.device,
        r.browser,
        r.os,
        r.ip,
        r.createdAtSec ?? nowSec,
      );
    }
  });
  runBatch(rows);

  const nowMs = Date.now();
  const lastPrune = lastPruneAtByDb.get(db) ?? 0;
  if (nowMs - lastPrune >= PRUNE_COOLDOWN_MS) {
    lastPruneAtByDb.set(db, nowMs);
    const days = Math.max(1, Math.min(365, Math.floor(retentionDays)));
    db.prepare(`DELETE FROM ${full} WHERE created_at < ?`).run(nowSec - days * 86_400);
  }
}

export type BucketMode = '5m' | 'hour' | 'day';

export interface PageViewOverview {
  lastVisitAt: string | null;
  bucketMode: BucketMode;
  kpis: {
    pv: number;
    prevPv: number;
    uv: number;
    prevUv: number;
    sessions: number;
    prevSessions: number;
    active5m: number;
    active30m: number;
  };
  trend: Array<{ label: string; bucketSec: number; pv: number; uv: number }>;
  sources: Array<{ type: TrafficSourceType; count: number }>;
  searchEngines: Array<{ name: string; count: number }>;
  utmSources: Array<{ source: string; campaign: string | null; count: number }>;
  regions: Array<{ label: string; count: number }>;
  devices: Array<{ name: string; count: number }>;
  browsers: Array<{ name: string; count: number }>;
  oses: Array<{ name: string; count: number }>;
  composition: {
    newVisitors: number;
    returningVisitors: number;
    memberVisitors: number;
    avgPvPerUv: number;
    bounceRate: number;
  };
  topPages: Array<{ path: string; pv: number; uv: number }>;
  landingPages: Array<{ path: string; sessions: number }>;
  siteRanking: Array<{ siteId: number; pv: number; uv: number; sessions: number }>;
}

const SHANGHAI_OFFSET_SEC = 8 * 3600;

function formatBucketLabel(bucketSec: number, mode: BucketMode): string {
  const d = new Date((bucketSec + SHANGHAI_OFFSET_SEC) * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (mode === 'day') return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function readPageViewOverview(
  db: Database.Database,
  opts: {
    fromSec: number;
    toSec: number;
    prevFromSec: number;
    prevToSec: number;
    siteId: number | null;
    bucketMode: BucketMode;
  },
): PageViewOverview {
  const full = ensurePageViewsTable(db);
  const siteFilter = opts.siteId !== null ? ' AND site_id = ?' : '';
  const siteArgs = opts.siteId !== null ? [opts.siteId] : [];
  const nowSec = Math.floor(Date.now() / 1000);

  const lastRow = db
    .prepare(`SELECT MAX(created_at) AS last_at FROM ${full} WHERE 1=1${siteFilter}`)
    .get(...siteArgs) as { last_at: number | null } | undefined;

  const cur = db
    .prepare(
      `SELECT COUNT(*) AS pv,
              COUNT(DISTINCT visitor_id) AS uv,
              COUNT(DISTINCT session_id) AS sessions,
              COUNT(DISTINCT CASE WHEN is_member = 1 THEN visitor_id END) AS member_uv
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}`,
    )
    .get(opts.fromSec, opts.toSec, ...siteArgs) as {
    pv: number;
    uv: number;
    sessions: number;
    member_uv: number;
  };

  const prev = db
    .prepare(
      `SELECT COUNT(*) AS pv,
              COUNT(DISTINCT visitor_id) AS uv,
              COUNT(DISTINCT session_id) AS sessions
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}`,
    )
    .get(opts.prevFromSec, opts.prevToSec, ...siteArgs) as {
    pv: number;
    uv: number;
    sessions: number;
  };

  const active = db
    .prepare(
      `SELECT COUNT(DISTINCT CASE WHEN created_at >= ? THEN visitor_id END) AS a5,
              COUNT(DISTINCT visitor_id) AS a30
       FROM ${full}
       WHERE created_at >= ?${siteFilter}`,
    )
    .get(nowSec - 300, nowSec - 1800, ...siteArgs) as { a5: number; a30: number };

  // 分桶趋势（本地时间 UTC+8 对齐，补齐空桶使折线连续）
  const stepSec =
    opts.bucketMode === '5m' ? 300 : opts.bucketMode === 'hour' ? 3600 : 86_400;
  const bucketExpr =
    opts.bucketMode === 'day'
      ? `((created_at + ${SHANGHAI_OFFSET_SEC}) / 86400) * 86400 - ${SHANGHAI_OFFSET_SEC}`
      : `(created_at / ${stepSec}) * ${stepSec}`;

  const rawBuckets = db
    .prepare(
      `SELECT ${bucketExpr} AS bucket,
              COUNT(*) AS pv,
              COUNT(DISTINCT visitor_id) AS uv
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}
       GROUP BY bucket
       ORDER BY bucket ASC`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{
    bucket: number;
    pv: number;
    uv: number;
  }>;
  const bucketMap = new Map(rawBuckets.map((b) => [b.bucket, b]));
  const startBucket =
    opts.bucketMode === 'day'
      ? Math.floor((opts.fromSec + SHANGHAI_OFFSET_SEC) / 86_400) * 86_400 - SHANGHAI_OFFSET_SEC
      : Math.floor(opts.fromSec / stepSec) * stepSec;
  const trend: PageViewOverview['trend'] = [];
  for (let b = startBucket; b < opts.toSec; b += stepSec) {
    const hit = bucketMap.get(b);
    trend.push({
      bucketSec: b,
      label: formatBucketLabel(b, opts.bucketMode),
      pv: hit?.pv ?? 0,
      uv: hit?.uv ?? 0,
    });
    if (trend.length >= 120) break;
  }

  // 访问来源（按会话入口统计）
  const sources = db
    .prepare(
      `SELECT source_type AS type, COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ? AND is_session_entry = 1${siteFilter}
       GROUP BY source_type
       ORDER BY count DESC`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{
    type: TrafficSourceType;
    count: number;
  }>;

  const searchEngines = db
    .prepare(
      `SELECT search_engine AS name, COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ? AND is_session_entry = 1 AND search_engine IS NOT NULL${siteFilter}
       GROUP BY search_engine
       ORDER BY count DESC
       LIMIT 10`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ name: string; count: number }>;

  const utmSources = db
    .prepare(
      `SELECT utm_source AS source, utm_campaign AS campaign, COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ? AND utm_source IS NOT NULL${siteFilter}
       GROUP BY utm_source, utm_campaign
       ORDER BY count DESC
       LIMIT 10`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{
    source: string;
    campaign: string | null;
    count: number;
  }>;

  const regions = db
    .prepare(
      `SELECT CASE
                WHEN country IS NOT NULL AND city IS NOT NULL AND city != country THEN country || ' ' || city
                WHEN country IS NOT NULL THEN country
                ELSE '未知地区'
              END AS label,
              COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}
       GROUP BY label
       ORDER BY count DESC
       LIMIT 10`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ label: string; count: number }>;

  const devices = db
    .prepare(
      `SELECT device AS name, COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}
       GROUP BY device
       ORDER BY count DESC`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ name: string; count: number }>;

  const browsers = db
    .prepare(
      `SELECT browser AS name, COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}
       GROUP BY browser
       ORDER BY count DESC
       LIMIT 8`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ name: string; count: number }>;

  const oses = db
    .prepare(
      `SELECT os AS name, COUNT(*) AS count
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}
       GROUP BY os
       ORDER BY count DESC
       LIMIT 8`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ name: string; count: number }>;

  // 访客构成：按浏览器去重（同一访客在窗口内有 is_new_visitor=1 归为新访客，否则回访访客）
  const newVisitorRow = db
    .prepare(
      `SELECT COUNT(DISTINCT visitor_id) AS n
       FROM ${full}
       WHERE created_at >= ? AND created_at < ? AND is_new_visitor = 1${siteFilter}`,
    )
    .get(opts.fromSec, opts.toSec, ...siteArgs) as { n: number };
  const newVisitors = newVisitorRow?.n ?? 0;
  const returningVisitors = Math.max(0, (cur?.uv ?? 0) - newVisitors);

  // 跳出率：单次会话仅有 1 次 PV 的会话占比
  const bounceRow = db
    .prepare(
      `SELECT COUNT(*) AS single_sessions
       FROM (
         SELECT session_id
         FROM ${full}
         WHERE created_at >= ? AND created_at < ?${siteFilter}
         GROUP BY session_id
         HAVING COUNT(*) = 1
       )`,
    )
    .get(opts.fromSec, opts.toSec, ...siteArgs) as { single_sessions: number };
  const sessions = cur?.sessions ?? 0;
  const bounceRate =
    sessions > 0 ? Math.round(((bounceRow?.single_sessions ?? 0) / sessions) * 1000) / 10 : 0;

  const topPages = db
    .prepare(
      `SELECT path, COUNT(*) AS pv, COUNT(DISTINCT visitor_id) AS uv
       FROM ${full}
       WHERE created_at >= ? AND created_at < ?${siteFilter}
       GROUP BY path
       ORDER BY pv DESC
       LIMIT 15`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ path: string; pv: number; uv: number }>;

  const landingPages = db
    .prepare(
      `SELECT path, COUNT(*) AS sessions
       FROM ${full}
       WHERE created_at >= ? AND created_at < ? AND is_session_entry = 1${siteFilter}
       GROUP BY path
       ORDER BY sessions DESC
       LIMIT 10`,
    )
    .all(opts.fromSec, opts.toSec, ...siteArgs) as Array<{ path: string; sessions: number }>;

  const siteRanking =
    opts.siteId === null
      ? (db
          .prepare(
            `SELECT site_id AS siteId,
                    COUNT(*) AS pv,
                    COUNT(DISTINCT visitor_id) AS uv,
                    COUNT(DISTINCT session_id) AS sessions
             FROM ${full}
             WHERE created_at >= ? AND created_at < ?
             GROUP BY site_id
             ORDER BY pv DESC
             LIMIT 20`,
          )
          .all(opts.fromSec, opts.toSec) as Array<{
          siteId: number;
          pv: number;
          uv: number;
          sessions: number;
        }>)
      : [];

  const pv = cur?.pv ?? 0;
  const uv = cur?.uv ?? 0;

  return {
    lastVisitAt: lastRow?.last_at ? new Date(lastRow.last_at * 1000).toISOString() : null,
    bucketMode: opts.bucketMode,
    kpis: {
      pv,
      prevPv: prev?.pv ?? 0,
      uv,
      prevUv: prev?.uv ?? 0,
      sessions,
      prevSessions: prev?.sessions ?? 0,
      active5m: active?.a5 ?? 0,
      active30m: active?.a30 ?? 0,
    },
    trend,
    sources,
    searchEngines,
    utmSources,
    regions,
    devices,
    browsers,
    oses,
    composition: {
      newVisitors,
      returningVisitors,
      memberVisitors: cur?.member_uv ?? 0,
      avgPvPerUv: uv > 0 ? Math.round((pv / uv) * 10) / 10 : 0,
      bounceRate,
    },
    topPages,
    landingPages,
    siteRanking,
  };
}

export interface PageViewLogRow {
  id: number;
  siteId: number;
  path: string;
  visitorId: string;
  sessionId: string;
  isNewVisitor: boolean;
  isMember: boolean;
  sourceType: TrafficSourceType;
  searchEngine: string | null;
  referrerHost: string | null;
  utmSource: string | null;
  country: string | null;
  city: string | null;
  device: DeviceType;
  browser: string;
  os: string;
  ip: string | null;
  createdAt: string;
}

export function readPageViewLogs(
  db: Database.Database,
  opts: {
    page: number;
    pageSize: number;
    siteId?: number | null;
    path?: string;
    sourceType?: string;
    device?: string;
    ip?: string;
    fromSec?: number;
    toSec?: number;
  },
): { logs: PageViewLogRow[]; total: number; page: number; pageSize: number } {
  const full = ensurePageViewsTable(db);
  const conds: string[] = [];
  const args: unknown[] = [];

  if (opts.siteId != null) {
    conds.push('site_id = ?');
    args.push(opts.siteId);
  }
  if (opts.path?.trim()) {
    conds.push('path LIKE ?');
    args.push(`%${opts.path.trim()}%`);
  }
  if (opts.sourceType?.trim()) {
    conds.push('source_type = ?');
    args.push(opts.sourceType.trim());
  }
  if (opts.device?.trim()) {
    conds.push('device = ?');
    args.push(opts.device.trim());
  }
  if (opts.ip?.trim()) {
    conds.push('ip LIKE ?');
    args.push(`%${opts.ip.trim()}%`);
  }
  if (opts.fromSec !== undefined) {
    conds.push('created_at >= ?');
    args.push(opts.fromSec);
  }
  if (opts.toSec !== undefined) {
    conds.push('created_at < ?');
    args.push(opts.toSec);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n FROM ${full} ${where}`)
    .get(...args) as { n: number };
  const total = totalRow?.n ?? 0;

  const pageSize = Math.max(1, Math.min(100, Math.floor(opts.pageSize)));
  const page = Math.max(1, Math.floor(opts.page));
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT id, site_id, path, visitor_id, session_id, is_new_visitor, is_member,
              source_type, search_engine, referrer_host, utm_source,
              country, city, device, browser, os, ip, created_at
       FROM ${full}
       ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, offset) as Array<Record<string, unknown>>;

  return {
    total,
    page,
    pageSize,
    logs: rows.map((r) => ({
      id: Number(r.id),
      siteId: Number(r.site_id),
      path: String(r.path),
      visitorId: String(r.visitor_id),
      sessionId: String(r.session_id),
      isNewVisitor: Number(r.is_new_visitor) === 1,
      isMember: Number(r.is_member) === 1,
      sourceType: String(r.source_type) as TrafficSourceType,
      searchEngine: r.search_engine ? String(r.search_engine) : null,
      referrerHost: r.referrer_host ? String(r.referrer_host) : null,
      utmSource: r.utm_source ? String(r.utm_source) : null,
      country: r.country ? String(r.country) : null,
      city: r.city ? String(r.city) : null,
      device: String(r.device) as DeviceType,
      browser: String(r.browser),
      os: String(r.os),
      ip: r.ip ? String(r.ip) : null,
      createdAt: new Date(Number(r.created_at) * 1000).toISOString(),
    })),
  };
}
