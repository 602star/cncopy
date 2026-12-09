import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { sites } from './tenant';

/**
 * 站点中文内容（content/sites/** 的数据库镜像，V2「内容入 DB」）。
 *
 * 目标：去掉前台 SSR 对文件系统 `content/sites/<slug>/site-content.json` 的
 * 依赖，多 web 副本改内容不再漂移（与 SQLite 单文件同机共享一致）。
 *
 * 迁移与回滚策略（见 docs/RUNBOOK.md 相关小节）：
 *   - 读：DB 优先，缺行回退文件系统（兼容存量内容）；
 *   - 写：双写 DB + 文件系统（文件系统仍是回滚副本）；
 *   - 一次性回填：`pnpm site:content-backfill` 将存量 JSON 导入 DB。
 *
 * content_json 存「确定性序列化后的 JSON 文本」，解析/校验仍由
 * @cncopy/site-bundle 的 parseSiteContent / serializeSiteContent 负责，
 * 避免 @cncopy/db 反向依赖 site-bundle。
 */
export const siteContents = sqliteTable('site_contents', {
  id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
  site_id: integer('site_id', { mode: 'number' })
    .notNull()
    .references(() => sites.id)
    .unique(),
  content_json: text('content_json').notNull(),
  draft_revision_id: integer('draft_revision_id'),
  published_revision_id: integer('published_revision_id'),
  version: integer('version').notNull().default(0),
  file_sync_pending: integer('file_sync_pending', { mode: 'boolean' }).notNull().default(false),
  updated_at: integer('updated_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
});

/** 内容快照不可覆盖；恢复旧内容会产生一个新快照。 */
export const siteContentRevisions = sqliteTable('site_content_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  site_id: integer('site_id').notNull().references(() => sites.id),
  content_json: text('content_json').notNull(),
  source: text('source').notNull(),
  created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  published_at: integer('published_at', { mode: 'timestamp' }),
}, (table) => [index('site_content_revisions_site_id_idx').on(table.site_id, table.id)]);
