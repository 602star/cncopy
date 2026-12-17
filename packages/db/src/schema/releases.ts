import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type {
  DistributionStatus,
  DistributionType,
  PanProvider,
  ReleaseSource,
  ReleaseStatus,
} from '@cncopy/shared';
import { projects } from './tenant';

export const releases = sqliteTable(
  'releases',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    project_id: integer('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    scheduled_at: integer('scheduled_at', { mode: 'timestamp' }),
    visible_since: integer('visible_since', { mode: 'timestamp' }),
    issue_note: text('issue_note'),
    awaiting_assets: integer('awaiting_assets', { mode: 'boolean' }).notNull().default(false),
    upstream_missing: integer('upstream_missing', { mode: 'boolean' }).notNull().default(false),
    github_release_id: integer('github_release_id', { mode: 'number' }),
    tag: text('tag').notNull(),
    name: text('name'),
    body: text('body'),
    published_at: integer('published_at', { mode: 'timestamp' }),
    prerelease: integer('prerelease', { mode: 'boolean' }).notNull().default(false),
    draft: integer('draft', { mode: 'boolean' }).notNull().default(false),
    status: text('status').$type<ReleaseStatus>().notNull().default('ACTIVE'),
    source: text('source').$type<ReleaseSource>().notNull().default('GITHUB'),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updated_at: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('releases_global_date').on(table.published_at, table.id),
    index('releases_preferred').on(
      table.project_id,
      table.draft,
      table.prerelease,
      table.published_at,
      table.id,
      table.status,
    ),
    index('releases_scheduled_idx').on(table.scheduled_at),
    uniqueIndex('releases_project_release_idx').on(table.project_id, table.github_release_id),
    index('releases_project_published_idx').on(table.project_id, table.published_at),
  ],
);

export const releaseAssets = sqliteTable(
  'release_assets',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    release_id: integer('release_id', { mode: 'number' })
      .notNull()
      .references(() => releases.id),
    project_id: integer('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    withdrawn: integer('withdrawn', { mode: 'boolean' }).notNull().default(false),
    github_asset_id: integer('github_asset_id', { mode: 'number' }),
    name: text('name').notNull(),
    size: integer('size', { mode: 'number' }).notNull(),
    content_type: text('content_type'),
    digest: text('digest'),
    browser_download_url: text('browser_download_url').notNull(),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updated_at: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('release_assets_project_asset_idx').on(table.project_id, table.github_asset_id),
    index('release_assets_release_id_idx').on(table.release_id),
  ],
);

export const assetDistributions = sqliteTable(
  'asset_distributions',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    // GITHUB 渠道挂在资产上;PAN(网盘)渠道挂在项目上。二者互斥:其一必填。
    asset_id: integer('asset_id', { mode: 'number' }).references(() => releaseAssets.id),
    project_id: integer('project_id', { mode: 'number' }).references(() => projects.id),
    type: text('type').$type<DistributionType>().notNull().default('GITHUB'),
    provider: text('provider').$type<PanProvider>().notNull().default('NONE'),
    url: text('url'),
    access_code: text('access_code'),
    status: text('status').$type<DistributionStatus>().notNull().default('PENDING'),
    sort_order: integer('sort_order').notNull().default(0),
    operator_note: text('operator_note'),
    // 巡检结果与人工状态分离，自动恢复不能重新启用人工禁用的链接。
    pan_health: text('pan_health').$type<'healthy' | 'dead' | 'unknown'>(),
    verified_at: integer('verified_at', { mode: 'timestamp' }),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updated_at: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index('distributions_by_status').on(
      table.type,
      table.status,
      table.project_id,
      table.pan_health,
    ),
    index('asset_distributions_asset_idx').on(table.asset_id, table.type, table.provider),
    index('asset_distributions_project_idx').on(table.project_id, table.type, table.provider),
  ],
);

// 项目级分享独立于版本发布。只记录管理员最后一次确认的版本，不改变渠道可用性。
export const panUploads = sqliteTable('pan_uploads', {
  distribution_id: integer('distribution_id')
    .primaryKey()
    .references(() => assetDistributions.id, { onDelete: 'cascade' }),
  release_id: integer('release_id')
    .notNull()
    .references(() => releases.id, { onDelete: 'cascade' }),
  confirmed_at: integer('confirmed_at', { mode: 'timestamp' }).notNull(),
});
