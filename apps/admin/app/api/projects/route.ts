import { projects } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { projectCreateSchema } from '@/lib/validation';
import { created, defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) => {
    const list = await db.select().from(projects).orderBy(projects.id);
    return ok({ projects: list });
  },
});

export const POST = defineApi({
  body: projectCreateSchema,
  handler: async ({ db, ip }, d) => {
    const inserted = await db
      .insert(projects)
      .values({
        key: d.key,
        name: d.name,
        official_url: d.official_url ?? null,
        docs_url: d.docs_url ?? null,
        github_owner: d.github_owner ?? null,
        github_repo: d.github_repo ?? null,
        github_visibility: d.github_visibility,
        source_auth_mode: d.source_auth_mode,
        license_name: d.license_name ?? null,
        authorization_expires_at: d.authorization_expires_at ? new Date(d.authorization_expires_at) : null,
        authorization_note: d.authorization_note ?? null,
      })
      .returning();

    const row = inserted[0];
    if (!row) return { kind: 'error', error: 'insert_failed', status: 500 };

    await writeAudit({
      action: 'project.create',
      entity_type: 'project',
      entity_id: row.id,
      after: row as unknown as Record<string, unknown>,
      ip,
    });

    return created(row);
  },
});
