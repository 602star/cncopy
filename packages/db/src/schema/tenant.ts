import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type {
  HostType,
  ProjectStatus,
  ProjectVisibility,
  SiteStatus,
  SourceAuthMode,
} from '@cncopy/shared';

// 分类可先创建再分配。名称在各自类型内唯一，项目中直接输入的新名称由迁移中的触发器登记。
export const projectClassifications = sqliteTable(
  'project_classifications',
  {
    kind: text('kind', { enum: ['group', 'tag'] }).notNull(),
    name: text('name').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.name] })],
);

export const projects = sqliteTable(
  'projects',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    key: text('key').notNull().unique(),
    name: text('name').notNull(),
    group_name: text('group_name'),
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),
    github_owner: text('github_owner'),
    github_repo: text('github_repo'),
    official_url: text('official_url'),
    docs_url: text('docs_url'),
    license_name: text('license_name'),
    authorization_expires_at: integer('authorization_expires_at', { mode: 'timestamp' }),
    authorization_note: text('authorization_note'),
    github_visibility: text('github_visibility')
      .$type<ProjectVisibility>()
      .notNull()
      .default('PUBLIC'),
    source_auth_mode: text('source_auth_mode').$type<SourceAuthMode>().notNull().default('NONE'),
    status: text('status').$type<ProjectStatus>().notNull().default('ACTIVE'),
    // GitHub 同步状态(§9.2)
    last_sync_at: integer('last_sync_at', { mode: 'timestamp' }),
    next_sync_at: integer('next_sync_at', { mode: 'timestamp' }),
    sync_status: text('sync_status'),
    consecutive_failures: integer('consecutive_failures').notNull().default(0),
    last_error: text('last_error'),
    github_etag: text('github_etag'),
    github_last_modified: text('github_last_modified'),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updated_at: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('projects_github_idx').on(table.github_owner, table.github_repo)],
);

export const sites = sqliteTable(
  'sites',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    project_id: integer('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    domain: text('domain').notNull().unique(),
    slug: text('slug').unique(),
    www_domain: text('www_domain'),
    download_domain: text('download_domain'),
    name_zh: text('name_zh'),
    brand_name: text('brand_name'),
    locale: text('locale').notNull().default('zh-CN'),
    announcement: text('announcement', { mode: 'json' }).$type<{
      text: string;
      url?: string | null;
      start?: string | null;
      end?: string | null;
    }>(),
    logo_url: text('logo_url'),
    theme_json: text('theme_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .$defaultFn(() => ({})),
    seo_json: text('seo_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .$defaultFn(() => ({})),
    analytics_json: text('analytics_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .$defaultFn(() => ({})),
    status: text('status').$type<SiteStatus>().notNull().default('DRAFT'),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    updated_at: integer('updated_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [index('sites_project_id_idx').on(table.project_id)],
);

export const siteHosts = sqliteTable(
  'site_hosts',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    site_id: integer('site_id', { mode: 'number' })
      .notNull()
      .references(() => sites.id),
    hostname: text('hostname').notNull(),
    host_type: text('host_type').$type<HostType>().notNull().default('PRIMARY'),
    is_canonical: integer('is_canonical', { mode: 'boolean' }).notNull().default(false),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    created_at: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('site_hosts_hostname_idx').on(table.hostname),
    index('site_hosts_site_id_idx').on(table.site_id),
  ],
);

export const publicationRules = sqliteTable('publication_rules', {
  project_id: integer('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  platforms: text('platforms', { mode: 'json' }).$type<string[]>().notNull().default([]),
  mode: text('mode').$type<'auto' | 'review' | 'delay'>().notNull(),
  hours: integer('hours').notNull().default(24),
});

export const siteRules = sqliteTable('site_rules', {
  site_id: integer('site_id')
    .primaryKey()
    .references(() => sites.id, { onDelete: 'cascade' }),
  ads: integer('ads', { mode: 'boolean' }).notNull().default(true),
  direct: integer('direct', { mode: 'boolean' }).notNull().default(true),
  github: integer('github', { mode: 'boolean' }).notNull().default(true),
  pan: integer('pan', { mode: 'boolean' }).notNull().default(true),
});

export const dailyReports = sqliteTable('daily_reports', {
  day: text('day').primaryKey(),
  payload: text('payload', { mode: 'json' }).$type<string[]>().notNull(),
  state: text('state').$type<'sending' | 'sent' | 'failed'>().notNull(),
  attempts: integer('attempts').notNull(),
  updated_at: integer('updated_at', { mode: 'timestamp' }).notNull(),
});
