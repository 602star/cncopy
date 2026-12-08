import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { sites } from './tenant';
import { releaseAssets } from './releases';
import { redeemCodes, downloadTickets } from './redeem';

export const downloadSessions = sqliteTable(
  'download_sessions',
  {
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
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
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
    index('download_events_site_created_idx').on(table.site_id, table.created_at),
    index('download_events_asset_created_idx').on(table.asset_id, table.created_at),
    index('download_events_created_idx').on(table.created_at),
  ],
);
