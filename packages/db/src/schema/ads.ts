import { uniqueIndex, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AdSlotFormat } from '@cncopy/shared';
import { sites } from './tenant';

export const adSlots = sqliteTable('ad_slots', {
  id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
  slot_key: text('slot_key').notNull().unique(),
  name: text('name').notNull(),
  /** 展示形态:决定前端渲染方式(横幅/侧栏竖版/赞助商墙/弹窗)。 */
  format: text('format').$type<AdSlotFormat>().notNull().default('banner'),
  allowed_formats: text('allowed_formats', { mode: 'json' }).$type<string[]>(),
  reserved_height: integer('reserved_height'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

export const adCampaigns = sqliteTable('ad_campaigns', {
  id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  type: text('type').notNull().default('internal'),
  target_url: text('target_url'),
  creative: text('creative', { mode: 'json' })
    .$type<Record<string, unknown>>()
    .notNull()
    .$defaultFn(() => ({})),
  start_at: integer('start_at', { mode: 'timestamp' }),
  end_at: integer('end_at', { mode: 'timestamp' }),
  priority: integer('priority').notNull().default(0),
  weight: integer('weight').notNull().default(1),
  /** 频控（V2）：{ max_impressions, window_minutes }，为空则不限制。 */
  frequency_cap: text('frequency_cap', { mode: 'json' }).$type<{
    max_impressions: number;
    window_minutes: number;
  } | null>(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

export const adPlacements = sqliteTable(
  'ad_placements',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    campaign_id: integer('campaign_id', { mode: 'number' })
      .notNull()
      .references(() => adCampaigns.id),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    slot_key: text('slot_key').notNull(),
    page_rule: text('page_rule'),
    device_rule: text('device_rule'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [index('ad_placements_site_slot_idx').on(table.site_id, table.slot_key)],
);

export const adEvents = sqliteTable(
  'ad_events',
  {
    event_id: text('event_id'),
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    campaign_id: integer('campaign_id', { mode: 'number' })
      .notNull()
      .references(() => adCampaigns.id),
    placement_id: integer('placement_id', { mode: 'number' }).references(() => adPlacements.id),
    slot_key: text('slot_key').notNull(),
    event_type: text('event_type').notNull(),
    ip_hash: text('ip_hash'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('ad_events_event_id_idx').on(table.event_id),
    index('ad_events_site_created_idx').on(table.site_id, table.created_at),
    index('ad_events_campaign_created_idx').on(table.campaign_id, table.created_at),
  ],
);
