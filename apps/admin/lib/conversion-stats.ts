import { sql, type Db } from '@cncopy/db';
import type { StatsRange } from './stats-range';

interface Counts {
  visits: number;
  clicked: number;
  issued: number;
  started: number;
  succeeded: number;
  github: number;
  pan: number;
}
export interface GuideConversionRow extends Counts {
  siteId: number;
  slug: string;
  title: string;
  conversionRate: number;
  lowSample: boolean;
}
export function readConversionStats(db: Db, range: StatsRange) {
  const from = range.from ? Math.floor(range.from.getTime() / 1000) : null;
  const to = Math.floor(range.to.getTime() / 1000);
  const ticketSite = range.siteId === null ? sql`1=1` : sql`t.site_id = ${range.siteId}`;
  const visitSite = range.siteId === null ? sql`1=1` : sql`v.site_id = ${range.siteId}`;
  const grantSite = range.siteId === null ? sql`1=1` : sql`g.site_id = ${range.siteId}`;
  // 以 Ticket 去重，Range/重试不会增加后续漏斗阶段人数。
  // 整文件成功必须有实际发送字节，HEAD、304 和单个 Range 都不能冒充文件完成。
  const tickets = sql`WITH observed_tickets AS (
    SELECT t.id, t.site_id, t.conversion_visit_id, t.created_at, t.expires_at,
      (EXISTS (SELECT 1 FROM download_attempts a WHERE a.ticket_id=t.id AND a.started_at>=t.created_at AND a.started_at<${to})
       OR EXISTS (SELECT 1 FROM download_sessions s WHERE s.ticket_id=t.id AND s.request_count>0 AND s.started_at>=t.created_at AND s.started_at<${to})) AS started,
      (asset.size>0 AND (
        EXISTS (SELECT 1 FROM download_sessions s WHERE s.ticket_id=t.id AND s.request_count>0
          AND s.range_count=0 AND s.outcome='success' AND s.bytes_sent>=asset.size AND s.started_at>=t.created_at AND s.completed_at<${to})
        OR EXISTS (SELECT 1 FROM download_attempts a WHERE a.ticket_id=t.id AND a.is_range=0
          AND a.state='ended' AND a.outcome='success' AND a.bytes_sent>=asset.size AND a.started_at>=t.created_at AND a.updated_at<${to})
      )) AS succeeded
    FROM download_tickets t JOIN release_assets asset ON asset.id=t.asset_id
    WHERE ${ticketSite} AND (${from} IS NULL OR t.created_at>=${from}) AND t.created_at<${to}
  )`;
  const visits = sql`${tickets}, visit_flags AS (
    SELECT v.id, v.site_id, v.guide_slug, v.guide_title,
      (v.clicked_at>=v.viewed_at AND v.clicked_at<${to}) AS clicked,
      EXISTS (SELECT 1 FROM observed_tickets t WHERE t.conversion_visit_id=v.id AND t.site_id=v.site_id AND t.created_at>=v.clicked_at AND v.clicked_at>=v.viewed_at) AS issued,
      EXISTS (SELECT 1 FROM observed_tickets t WHERE t.conversion_visit_id=v.id AND t.site_id=v.site_id AND t.created_at>=v.clicked_at AND v.clicked_at>=v.viewed_at AND t.started) AS started,
      EXISTS (SELECT 1 FROM observed_tickets t WHERE t.conversion_visit_id=v.id AND t.site_id=v.site_id AND t.created_at>=v.clicked_at AND v.clicked_at>=v.viewed_at AND t.started AND t.succeeded) AS succeeded,
      EXISTS (SELECT 1 FROM download_events e WHERE e.conversion_visit_id=v.id AND e.site_id=v.site_id AND e.channel='github' AND e.created_at>=v.clicked_at AND e.created_at<${to}) AS github,
      EXISTS (SELECT 1 FROM download_events e WHERE e.conversion_visit_id=v.id AND e.site_id=v.site_id AND e.channel LIKE 'pan:%' AND e.created_at>=v.clicked_at AND e.created_at<${to}) AS pan
    FROM conversion_visits v WHERE ${visitSite} AND (${from} IS NULL OR v.viewed_at>=${from}) AND v.viewed_at<${to}
  )`;
  const sums = sql`COUNT(*) AS visits, COALESCE(SUM(clicked),0) AS clicked, COALESCE(SUM(issued),0) AS issued,
    COALESCE(SUM(started),0) AS started, COALESCE(SUM(succeeded),0) AS succeeded,
    COALESCE(SUM(github),0) AS github, COALESCE(SUM(pan),0) AS pan`;
  const funnel = db.get<Counts>(sql`${visits} SELECT ${sums} FROM visit_flags`)!;
  const guides = db
    .all<Counts & { siteId: number; slug: string; title: string }>(
      sql`${visits}
    SELECT site_id AS siteId, guide_slug AS slug, MAX(guide_title) AS title, ${sums}
    FROM visit_flags GROUP BY site_id, guide_slug ORDER BY succeeded DESC, issued DESC, visits DESC, site_id, guide_slug LIMIT 20`,
    )
    .map((row) => ({
      ...row,
      conversionRate: row.visits ? row.succeeded / row.visits : 0,
      lowSample: row.visits < 10,
    }));
  const free = db.get<{
    issued: number;
    started: number;
    succeeded: number;
    expiredUnused: number;
    pendingUnused: number;
    settled: number;
  }>(sql`${tickets}
    SELECT COUNT(DISTINCT g.ticket_id) AS issued,
      COUNT(DISTINCT CASE WHEN t.started THEN g.ticket_id END) AS started,
      COUNT(DISTINCT CASE WHEN t.succeeded THEN g.ticket_id END) AS succeeded,
      COUNT(DISTINCT CASE WHEN NOT t.started AND t.expires_at<${to} THEN g.ticket_id END) AS expiredUnused,
      COUNT(DISTINCT CASE WHEN NOT t.started AND t.expires_at>=${to} THEN g.ticket_id END) AS pendingUnused,
      COUNT(DISTINCT CASE WHEN t.expires_at<${to} THEN g.ticket_id END) AS settled
    FROM free_quota_grants g JOIN observed_tickets t ON t.id=g.ticket_id AND t.site_id=g.site_id
    WHERE ${grantSite} AND (${from} IS NULL OR g.created_at>=${from}) AND g.created_at<${to}`)!;
  const attemptSite = range.siteId === null ? sql`1=1` : sql`t.site_id=${range.siteId}`;
  const sessionSite = range.siteId === null ? sql`1=1` : sql`s.site_id=${range.siteId}`;
  // 持久化尝试覆盖繁忙/排水拒绝；旧版数据用会话回退，相同请求不重复计数。
  const failures = db.all<{ reason: string; count: number }>(sql`WITH failures AS (
    SELECT COALESCE(NULLIF(a.outcome,''),'UNKNOWN') AS reason FROM download_attempts a
      JOIN download_tickets t ON t.id=a.ticket_id
      WHERE ${attemptSite} AND a.state='failed' AND (${from} IS NULL OR a.started_at>=${from}) AND a.started_at<${to} AND a.updated_at<${to}
    UNION ALL
    SELECT COALESCE(NULLIF(s.outcome,''),'UNKNOWN') FROM download_sessions s
      WHERE ${sessionSite} AND s.request_count>0 AND s.outcome IS NOT NULL AND s.outcome != 'success'
      AND (${from} IS NULL OR s.started_at>=${from}) AND s.started_at<${to} AND s.completed_at<${to}
      AND NOT EXISTS (SELECT 1 FROM download_attempts a WHERE a.ticket_id=s.ticket_id AND a.started_at=s.started_at)
  ) SELECT reason, COUNT(*) AS count FROM failures GROUP BY reason ORDER BY count DESC, reason LIMIT 20`);
  const coverage = db.get<{ firstVisit: number | null }>(
    sql`SELECT MIN(viewed_at) AS firstVisit FROM conversion_visits v WHERE ${visitSite}`,
  )!;
  return {
    funnel,
    guides,
    failures,
    freeDirect: { ...free, unusedRate: free.settled ? free.expiredUnused / free.settled : null },
    firstVisit: coverage.firstVisit ? new Date(coverage.firstVisit * 1000).toISOString() : null,
    sessionMinutes: 30,
    sampleMinimum: 10,
  };
}
