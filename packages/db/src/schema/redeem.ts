import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { RedeemScopeType, TicketStatus } from '@cncopy/shared';
import { conversionVisits } from './conversions';
import { members } from './members';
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
    member_id: integer('member_id').references(() => members.id),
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
    index('redeem_codes_member_idx').on(table.member_id),
    uniqueIndex('redeem_codes_hash_idx').on(table.code_hash),
    index('redeem_codes_site_enabled_idx').on(table.site_id, table.enabled),
    index('redeem_codes_batch_idx').on(table.batch_id),
  ],
);

export const downloadTickets = sqliteTable(
  'download_tickets',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    member_id: integer('member_id').references(() => members.id, {onDelete:'set null'}),
    token_hash: text('token_hash').notNull(),
    conversion_visit_id: integer('conversion_visit_id').references(() => conversionVisits.id, { onDelete: 'set null' }),
    // 兑换码签发时指向 redeem_codes.id；免费高速直链签发时为 NULL。
    code_id: integer('code_id', { mode: 'number' }).references(() => redeemCodes.id),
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
    index('ticket_member_history').on(table.member_id, table.site_id, table.created_at),
    uniqueIndex('download_tickets_hash_idx').on(table.token_hash),
    index('download_tickets_expires_idx').on(table.expires_at),
    index('download_tickets_status_expires_idx').on(table.status, table.expires_at),
    index('download_tickets_asset_idx').on(table.asset_id),
    index('download_tickets_conversion_idx').on(table.conversion_visit_id),
    index('download_tickets_code_created_site_idx').on(
      table.code_id,
      table.created_at,
      table.site_id,
    ),
    index('download_tickets_site_created_idx').on(table.site_id, table.created_at),
  ],
);

/**
 * 访客免费高速直链领取记录（滑动窗口配额控制：N 天 M 次）。
 *
 * 所有身份维度均只落 HMAC-SHA256 摘要（不存明文 IP / 指纹 / Cookie）：
 * - visitor_id_hash : 服务端签发的 HttpOnly 访客 Cookie 摘要
 * - fp_hash         : 前端 FingerprintJS 浏览器指纹摘要（可空，缺省时按严格 IP 控制）
 * - ip_hash         : 真实客户端 IP 摘要
 */
export const freeQuotaGrants = sqliteTable(
  'free_quota_grants',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    asset_id: integer('asset_id', { mode: 'number' })
      .notNull()
      .references(() => releaseAssets.id),
    ticket_id: integer('ticket_id', { mode: 'number' })
      .notNull()
      .references(() => downloadTickets.id),
    visitor_id_hash: text('visitor_id_hash').notNull(),
    fp_hash: text('fp_hash'),
    ip_hash: text('ip_hash').notNull(),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    index('free_quota_grants_visitor_idx').on(table.visitor_id_hash, table.created_at),
    index('free_quota_grants_fp_idx').on(table.fp_hash, table.created_at),
    index('free_quota_grants_ip_idx').on(table.ip_hash, table.created_at),
    index('free_quota_grants_site_created_idx').on(table.site_id, table.created_at),
    index('free_quota_grants_created_idx').on(table.created_at),
  ],
);

// 仅保存代理请求编号、票据和 Range 组合后的摘要。短期共享记录供多个网关原子去重。
export const downloadRequestCharges = sqliteTable(
  'download_request_charges',
  {
    // 同一受信代理请求的在途次数，0 表示已确认扣次。
    pending: integer('pending').notNull().default(0),
    request_hash: text('request_hash').primaryKey(),
    ticket_id: integer('ticket_id', { mode: 'number' })
      .notNull()
      .references(() => downloadTickets.id, { onDelete: 'cascade' }),
    expires_at: integer('expires_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => [
    index('download_request_charges_expiry_idx').on(table.expires_at),
    index('download_request_charges_ticket_idx').on(table.ticket_id),
  ],
);

// 只有专用 API 批次才有此记录。随机种子与独立的服务端密钥共同派生卡密。
export const cardInventory = sqliteTable('card_inventory', {
  code_id: integer('code_id').primaryKey().references(() => redeemCodes.id, { onDelete: 'cascade' }),
  seed: text('seed').notNull(),
  prefix: text('prefix').notNull(),
  order_id: text('order_id').unique(),
  idempotency_key: text('idempotency_key').unique(),
  issued_at: integer('issued_at', { mode: 'timestamp' }),
});
