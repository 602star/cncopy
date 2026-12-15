import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { Db } from './client';
import { publicationRules, releases, auditLogs } from './schema';
export function initialPublication(db: Db, project: number, now = new Date()) {
  const rule = db
    .select()
    .from(publicationRules)
    .where(eq(publicationRules.project_id, project))
    .get();
  const mode = rule?.mode ?? 'auto';
  return {
    status: mode === 'auto' ? ('ACTIVE' as const) : ('DRAFT' as const),
    scheduled_at: mode === 'delay' ? new Date(+now + rule!.hours * 3600000) : null,
  };
}
export function publishScheduled(db: Db, now = new Date()) {
  const where = and(
    eq(releases.status, 'DRAFT'),
    eq(releases.draft, false),
    eq(releases.upstream_missing, false),
    isNotNull(releases.scheduled_at),
    lte(releases.scheduled_at, now),
  );
  return db.transaction(
    (tx) => {
      const rows = tx
        .update(releases)
        .set({
          status: sql`case when prerelease=1 then 'PRERELEASE' else 'ACTIVE' end`,
          scheduled_at: null,
          visible_since: now,
          updated_at: now,
        })
        .where(where)
        .returning({ id: releases.id, status: releases.status })
        .all();
      for (const row of rows)
        tx.insert(auditLogs)
          .values({
            action: 'release.publish_scheduled',
            actor: 'maintenance',
            entity_type: 'release',
            entity_id: row.id,
            after: { status: row.status },
          })
          .run();
      return rows.length;
    },
    { behavior: 'immediate' },
  );
}
