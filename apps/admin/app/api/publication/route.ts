import { z } from 'zod';
import { projects, publicationRules, eq } from '@cncopy/db';
import { defineApi, ok, notFound } from '@/lib/api';
import { writeAuditInTransaction } from '@/lib/audit';
export const GET = defineApi({ handler: ({ db }) => ok(db.select().from(publicationRules).all()) });
export const PUT = defineApi({
  body: z.object({
    project_id: z.number().int().positive(),
    platforms: z
      .array(z.enum(['windows', 'macos', 'linux', 'android', 'other']))
      .max(5)
      .optional(),
    mode: z.enum(['auto', 'review', 'delay']),
    hours: z.number().int().min(1).max(720),
  }),
  handler: ({ db, ip }, body) =>
    db.transaction(
      (tx) => {
        const id = body.project_id;
        if (!tx.select({ id: projects.id }).from(projects).where(eq(projects.id, id)).get())
          return notFound();
        const before = tx
          .select()
          .from(publicationRules)
          .where(eq(publicationRules.project_id, id))
          .get();
        tx.insert(publicationRules)
          .values(body)
          .onConflictDoUpdate({ target: publicationRules.project_id, set: body })
          .run();
        tx.update(projects)
          .set({ github_etag: null, github_last_modified: null, next_sync_at: new Date() })
          .where(eq(projects.id, id))
          .run();
        writeAuditInTransaction(tx, {
          ip,
          action: 'project.publication',
          entity_type: 'project',
          entity_id: id,
          before,
          after: body,
        });
        return ok(body);
      },
      { behavior: 'immediate' },
    ),
});
