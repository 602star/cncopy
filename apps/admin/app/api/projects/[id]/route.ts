import { eq } from '@cncopy/db';
import { projects } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { projectUpdateSchema } from '@/lib/validation';
import { defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineIdApi({
  handler: async ({ db }, id) => {
    const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    const row = rows[0];
    if (!row) return notFound();
    return ok(row);
  },
});

export const PATCH = defineIdApi({
  body: projectUpdateSchema,
  handler: async ({ db, ip }, id, d) => {
    const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    const before = existing[0];
    if (!before) return notFound();

    await db
      .update(projects)
      .set({
        ...(d.group_name !== undefined ? { group_name: d.group_name } : {}),
        ...(d.tags !== undefined ? { tags: d.tags } : {}),
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.key !== undefined ? { key: d.key } : {}),
        ...(d.official_url !== undefined ? { official_url: d.official_url ?? null } : {}),
        ...(d.docs_url !== undefined ? { docs_url: d.docs_url ?? null } : {}),
        ...(d.github_owner !== undefined ? { github_owner: d.github_owner ?? null } : {}),
        ...(d.github_repo !== undefined ? { github_repo: d.github_repo ?? null } : {}),
        ...(d.github_visibility !== undefined ? { github_visibility: d.github_visibility } : {}),
        ...(d.source_auth_mode !== undefined ? { source_auth_mode: d.source_auth_mode } : {}),
        ...(d.license_name !== undefined ? { license_name: d.license_name ?? null } : {}),
        ...(d.authorization_expires_at !== undefined
          ? { authorization_expires_at: d.authorization_expires_at ? new Date(d.authorization_expires_at) : null }
          : {}),
        ...(d.authorization_note !== undefined ? { authorization_note: d.authorization_note ?? null } : {}),
        ...(d.status !== undefined ? { status: d.status } : {}),
        updated_at: new Date(),
      })
      .where(eq(projects.id, id));

    const updated = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    const after = updated[0];
    if (!after) return notFound();

    await writeAudit({
      action: 'project.update',
      entity_type: 'project',
      entity_id: id,
      before: before as unknown as Record<string, unknown>,
      after: after as unknown as Record<string, unknown>,
      ip,
    });

    return ok(after);
  },
});
