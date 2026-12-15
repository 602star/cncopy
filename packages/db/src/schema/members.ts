import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sites } from './tenant';

const timestamp = (name: string) => integer(name, { mode: 'timestamp' });
const site = () =>
  integer('site_id')
    .notNull()
    .references(() => sites.id);

// 前台账号归属站点，独立于管理员会话。订阅游标只向前移动。
export const members = sqliteTable(
  'members',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    site_id: site(),
    email: text('email').notNull(),
    created_at: timestamp('created_at')
      .notNull()
      .$defaultFn(() => new Date()),
    subscribed_at: timestamp('subscribed_at'),
    unsubscribe_key: text('unsubscribe_key').unique(),
    notified_at: timestamp('notified_at'),
    notified_release: integer('notified_release'),
    pending_release: integer('pending_release'),
    attempts: integer('attempts').notNull().default(0),
    retry_at: timestamp('retry_at'),
  },
  (t) => [
    uniqueIndex('members_site_email').on(t.site_id, t.email),
    index('members_subscription').on(t.site_id, t.subscribed_at, t.notified_at),
  ],
);

export const memberSessions = sqliteTable(
  'member_sessions',
  {
    digest: text('digest').primaryKey(),
    member_id: integer('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    expires_at: timestamp('expires_at').notNull(),
  },
  (t) => [index('member_sessions_expiry').on(t.expires_at)],
);

export const memberChallenges = sqliteTable(
  'member_challenges',
  {
    site_id: site(),
    email: text('email').notNull(),
    digest: text('digest').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expires_at: timestamp('expires_at').notNull(),
  },
  (t) => [
    uniqueIndex('member_challenge_identity').on(t.site_id, t.email),
    index('member_challenge_expiry').on(t.expires_at),
  ],
);
