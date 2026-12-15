import { eq, inArray, projects } from '@cncopy/db';
import { conflict, defineApi, notFound, ok } from '@/lib/api';
import { writeAudit } from '@/lib/audit';
import { MAX_TAGS, uniqueTags } from '@/lib/project-classification';
import { projectBatchSchema } from '@/lib/validation';

export const runtime = 'nodejs';

export const POST = defineApi({
  body: projectBatchSchema,
  handler: async ({ db, ip }, body) => {
    const result = db.transaction(
      (tx) => {
        const before = tx
          .select({ id: projects.id, group_name: projects.group_name, tags: projects.tags })
          .from(projects)
          .where(inArray(projects.id, body.ids))
          .all();
        if (before.length !== body.ids.length) return notFound('project_not_found');

        const after = before.map((p) => {
          if (body.action === 'group') return { ...p, group_name: body.group_name };
          const tags =
            body.action === 'add'
              ? uniqueTags([...p.tags, ...body.tags])
              : p.tags.filter((tag) => !body.tags.includes(tag));
          return { ...p, tags };
        });
        const overflow = after.find((p) => p.tags.length > MAX_TAGS);
        if (overflow) {
          return conflict(
            'tag_limit',
            `项目 #${overflow.id} 将超过 ${MAX_TAGS} 个标签，本次未修改任何项目`,
          );
        }
        const updated_at = new Date();
        for (const { id, group_name, tags } of after) {
          tx.update(projects)
            .set({ group_name, tags, updated_at })
            .where(eq(projects.id, id))
            .run();
        }
        return { before, after };
      },
      { behavior: 'immediate' },
    );

    if ('kind' in result) return result;
    await writeAudit({
      action: 'project.batch_classification',
      entity_type: 'project',
      before: { projects: result.before },
      after: { projects: result.after },
      ip,
    });
    return ok({ updated: result.after.length });
  },
});
