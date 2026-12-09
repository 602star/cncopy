import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sites } from './tenant';

/** 30 分钟匿名浏览会话在同站同教程只计一次；不保存原始 Cookie 或 IP。 */
export const conversionVisits = sqliteTable(
  'conversion_visits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    site_id: integer('site_id')
      .notNull()
      .references(() => sites.id),
    visitor_hash: text('visitor_hash').notNull(),
    guide_slug: text('guide_slug').notNull(),
    guide_title: text('guide_title').notNull(),
    viewed_at: integer('viewed_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    clicked_at: integer('clicked_at', { mode: 'timestamp' }),
  },
  (table) => [
    uniqueIndex('conversion_visits_session_guide_idx').on(
      table.site_id,
      table.visitor_hash,
      table.guide_slug,
    ),
    index('conversion_visits_site_viewed_idx').on(table.site_id, table.viewed_at),
    index('conversion_visits_viewed_idx').on(table.viewed_at),
  ],
);
