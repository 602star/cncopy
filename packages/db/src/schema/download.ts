import { uniqueIndex, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { conversionVisits } from './conversions';
import { sites } from './tenant';
import { releaseAssets } from './releases';
import { redeemCodes, downloadTickets } from './redeem';

export const downloadSessions = sqliteTable(
  'download_sessions',
  {
    event_id: text('event_id'),
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    asset_id: integer('asset_id', { mode: 'number' })
      .notNull()
      .references(() => releaseAssets.id),
    ticket_id: integer('ticket_id', { mode: 'number' }).references(() => downloadTickets.id),
    code_id: integer('code_id', { mode: 'number' }).references(() => redeemCodes.id),
    cache_mode: text('cache_mode'),
    started_at: integer('started_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
    completed_at: integer('completed_at', { mode: 'timestamp' }),
    request_count: integer('request_count').notNull().default(0),
    range_count: integer('range_count').notNull().default(0),
    bytes_sent: integer('bytes_sent', { mode: 'number' }).notNull().default(0),
    origin_bytes: integer('origin_bytes', { mode: 'number' }).notNull().default(0),
    cache_hit_bytes: integer('cache_hit_bytes', { mode: 'number' }).notNull().default(0),
    outcome: text('outcome'),
    ip_hash: text('ip_hash'),
    country: text('country'),
    user_agent_class: text('user_agent_class'),
    city: text('city'),
    asn_org: text('asn_org'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('download_sessions_event_id_idx').on(table.event_id),
    index('download_sessions_site_created_idx').on(table.site_id, table.created_at),
    index('download_sessions_asset_created_idx').on(table.asset_id, table.created_at),
    index('download_sessions_created_idx').on(table.created_at),
    index('download_sessions_ticket_idx').on(table.ticket_id),
    index('download_sessions_code_idx').on(table.code_id),
  ],
);

export const downloadEvents = sqliteTable(
  'download_events',
  {
    event_id: text('event_id'),
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    conversion_visit_id: integer('conversion_visit_id').references(() => conversionVisits.id, { onDelete: 'set null' }),
    // 项目级网盘(PAN)跳转没有具体资产,故允许为空。
    asset_id: integer('asset_id', { mode: 'number' }).references(() => releaseAssets.id),
    channel: text('channel').notNull(),
    code_id: integer('code_id', { mode: 'number' }),
    ticket_id: integer('ticket_id', { mode: 'number' }),
    cache_status: text('cache_status'),
    bytes_sent: integer('bytes_sent', { mode: 'number' }).notNull().default(0),
    country: text('country'),
    referrer: text('referrer'),
    ip_hash: text('ip_hash'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('download_events_event_id_idx').on(table.event_id),
    index('download_events_site_created_idx').on(table.site_id, table.created_at),
    index('download_events_asset_created_idx').on(table.asset_id, table.created_at),
    index('download_events_created_idx').on(table.created_at),
    index('download_events_conversion_idx').on(table.conversion_visit_id),
  ],
);

/** 同一次领取的加密响应，随 ticket 到期清理，不落明文凭证。 */
export const ticketIssueReplays = sqliteTable('ticket_issue_replays', {
  key_hash: text('key_hash').primaryKey(),
  binding_hash: text('binding_hash').notNull(),
  response_ciphertext: text('response_ciphertext').notNull(),
  expires_at: integer('expires_at', { mode: 'timestamp' }).notNull(),
}, table => [index('ticket_issue_replays_expires_idx').on(table.expires_at)]);

/** 下载请求生命周期；Range 请求各自记录，不推断整个文件完成。 */
export const quotaRecoveries = sqliteTable('quota_recoveries', {
  id: integer('id').primaryKey(),
  total: integer('total').notNull().default(0),
});

export const downloadAttempts = sqliteTable('download_attempts', {
  charge_hash: text('charge_hash'),
  refunded: integer('refunded', { mode: 'boolean' }).notNull().default(false),
  id: text('id').primaryKey(),
  ticket_id: integer('ticket_id').notNull().references(() => downloadTickets.id),
  state: text('state').notNull(),
  is_range: integer('is_range', { mode: 'boolean' }).notNull().default(false),
  bytes_sent: integer('bytes_sent').notNull().default(0),
  outcome: text('outcome'),
  started_at: integer('started_at', { mode: 'timestamp' }).notNull(),
  updated_at: integer('updated_at', { mode: 'timestamp' }).notNull(),
}, table => [index('download_attempts_ticket_started_idx').on(table.ticket_id, table.started_at),
  index('download_attempts_updated_idx').on(table.updated_at)]);

// 同站点、下载目标和原因合并为一条待办，后续反馈会重新打开已处理的记录。
export const downloadFeedback = sqliteTable('download_feedback', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  site_id: integer('site_id').notNull().references(() => sites.id, { onDelete: 'cascade' }),
  target: text('target').notNull(),
  reason: text('reason').notNull(),
  reports: integer('reports').notNull().default(1),
  updated_at: integer('updated_at', { mode: 'timestamp' }).notNull(),
  resolved_at: integer('resolved_at', { mode: 'timestamp' }),
}, t => [
  uniqueIndex('feedback_target_idx').on(t.site_id, t.target, t.reason),
  index('feedback_pending_idx').on(t.resolved_at, t.updated_at),
]);
