import { index, integer, sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core';
import { projects, sites } from './tenant';

export const projectPolicy = sqliteTable('project_policy', {
  project_id: integer('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  tier: text('tier').$type<'priority' | 'normal' | 'low'>().notNull().default('normal'),
  providers: text('providers', { mode: 'json' }).$type<string[]>().notNull().default([]),
  history_before: integer('history_before'),
  history_pending: integer('history_pending', { mode: 'boolean' }).notNull().default(false),
});
export const directorySites = sqliteTable('directory_sites', {
  site_id: integer('site_id')
    .primaryKey()
    .references(() => sites.id, { onDelete: 'cascade' }),
  listed: integer('listed', { mode: 'boolean' }).notNull(),
});
export const importRows = sqliteTable(
  'import_rows',
  {
    batch: text('batch').notNull(),
    line: integer('line').notNull(),
    input: text('input', { mode: 'json' }).$type<unknown>().notNull(),
    state: text('state').notNull(),
    detail: text('detail').notNull(),
    fingerprint: text('fingerprint').notNull(),
    site_id: integer('site_id'),
    updated: integer('updated').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.batch, t.line] }),
    index('import_state').on(t.batch, t.state, t.line),
    index('import_time').on(t.updated),
  ],
);
export const workItems = sqliteTable(
  'work_items',
  {
    project_id: integer('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    detail: text('detail').notNull(),
    owner: text('owner'),
    opened: integer('opened').notNull(),
    resolved: integer('resolved'),
  },
  (t) => [
    primaryKey({ columns: [t.project_id, t.kind] }),
    index('work_open').on(t.resolved, t.kind, t.opened),
  ],
);
export const rolloutSites = sqliteTable('rollout_sites', {
  site_id: integer('site_id')
    .primaryKey()
    .references(() => sites.id, { onDelete: 'cascade' }),
  batch: text('batch').notNull(),
  state: text('state').notNull(),
  detail: text('detail').notNull(),
  updated: integer('updated').notNull(),
});

export const panSummary = sqliteTable('pan_summary', {
  project_id: integer('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  pending: integer('pending').notNull(),
  outdated: integer('outdated').notNull(),
});
