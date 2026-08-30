import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { RedeemScopeType, TicketStatus } from '@cncopy/shared';
import { sites } from './tenant';
import { releaseAssets } from './releases';

export const redeemBatches = sqliteTable('redeem_batches', {
  id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  quantity: integer('quantity').notNull(),
  sales_channel: text('sales_channel'),
  note: text('note'),
  created_by: text('created_by'),
  created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

export const redeemCodes = sqliteTable(
  'redeem_codes',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    code_hash: text('code_hash').notNull(),
    code_prefix: text('code_prefix').notNull(),
    max_uses: integer('max_uses'),
    used_count: integer('used_count').notNull().default(0),
    valid_from: integer('valid_from', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
    expires_at: integer('expires_at', { mode: 'timestamp' }),
    scope_type: text('scope_type').$type<RedeemScopeType>().notNull().default('site'),
    scope_id: integer('scope_id', { mode: 'number' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    batch_id: integer('batch_id', { mode: 'number' }).references(() => redeemBatches.id),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('redeem_codes_hash_idx').on(table.code_hash),
    index('redeem_codes_site_enabled_idx').on(table.site_id, table.enabled),
    index('redeem_codes_batch_idx').on(table.batch_id),
  ],
);

export const downloadTickets = sqliteTable(
  'download_tickets',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    token_hash: text('token_hash').notNull(),
    code_id: integer('code_id', { mode: 'number' })
      .notNull()
      .references(() => redeemCodes.id),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    asset_id: integer('asset_id', { mode: 'number' })
      .notNull()
      .references(() => releaseAssets.id),
    expires_at: integer('expires_at', { mode: 'timestamp' }).notNull(),
    consumed_at: integer('consumed_at', { mode: 'timestamp' }),
    max_requests: integer('max_requests').notNull().default(16),
    status: text('status').$type<TicketStatus>().notNull().default('ACTIVE'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('download_tickets_hash_idx').on(table.token_hash),
    index('download_tickets_expires_idx').on(table.expires_at),
    index('download_tickets_asset_idx').on(table.asset_id),
  ],
);
