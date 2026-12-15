import { and, eq, projectClassifications, projects, sql } from '@cncopy/db';
import { conflict, defineApi, ok } from '@/lib/api';
import { writeAuditInTransaction } from '@/lib/audit';
import { uniqueTags } from '@/lib/project-classification';
import { classificationSchema } from '@/lib/validation';

export const runtime = 'nodejs';

export const POST = defineApi({
  body: classificationSchema,
  handler: ({ db, ip }, change) =>
    db.transaction(
      (tx) => {
        const { action, kind, name, target } = change;
        const match = (value: string) =>
          and(eq(projectClassifications.kind, kind), eq(projectClassifications.name, value));
        const exists = (value: string) =>
          !!tx.select().from(projectClassifications).where(match(value)).get();
        const duplicate = () =>
          conflict('classification_exists', '名称已存在，如需归入已有分类，请使用合并。');
        const stale = () =>
          conflict('classification_changed', '分类或关联项目已变化，已重新加载，请核对后再操作。');
        const audit = {
          action: `project_classification.${action}`,
          entity_type: 'project_classification' as const,
          ip,
        };
        if (change.action === 'create') {
          if (exists(name)) return duplicate();
          tx.insert(projectClassifications).values({ kind, name }).run();
          writeAuditInTransaction(tx, { ...audit, after: { kind, name } });
          return ok({ updated: 0 });
        }

        if (!exists(name)) return stale();
        if (target === name) return conflict('same_classification', '请选择不同的名称。');
        if (change.action === 'rename' && exists(change.target)) return duplicate();
        if (change.action === 'merge' && !exists(change.target)) return stale();

        const where =
          kind === 'group'
            ? eq(projects.group_name, name)
            : sql`exists (select 1 from json_each(${projects.tags}) where value = ${name})`;
        const affected = tx
          .select({ id: projects.id, tags: projects.tags })
          .from(projects)
          .where(where)
          .all();
        const expected = new Set(change.project_ids);
        if (affected.length !== expected.size || affected.some((p) => !expected.has(p.id)))
          return stale();

        if (change.action === 'rename') {
          tx.update(projectClassifications).set({ name: change.target }).where(match(name)).run();
        } else {
          tx.delete(projectClassifications).where(match(name)).run();
        }
        const updated_at = new Date();
        if (kind === 'group') {
          tx.update(projects)
            .set({ group_name: target ?? null, updated_at })
            .where(where)
            .run();
        } else {
          for (const p of affected) {
            const tags =
              target === undefined
                ? p.tags.filter((t) => t !== name)
                : uniqueTags(p.tags.map((t) => (t === name ? target : t)));
            tx.update(projects).set({ tags, updated_at }).where(eq(projects.id, p.id)).run();
          }
        }
        writeAuditInTransaction(tx, {
          ...audit,
          before: { kind, name, project_ids: affected.map((p) => p.id) },
          after: { kind, name: target ?? null, updated: affected.length },
        });
        return ok({ updated: affected.length });
      },
      { behavior: 'immediate' },
    ),
});
