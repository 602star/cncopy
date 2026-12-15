import { count, eq, projectClassifications, projects, siteHosts, sites, sql } from '@cncopy/db';
import { projectColumns } from '@/lib/project-columns';
import { writeAudit } from '@/lib/audit';
import { projectCreateSchema } from '@/lib/validation';
import { created, defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: ({ db, request }) => {
    const params = new URL(request.url).searchParams;
    if (params.get('view') === 'options') {
      return ok({ projects: db.select(projectColumns).from(projects).orderBy(projects.id).all() });
    }
    const includeCatalog = params.get('include') === 'classifications';
    return db.transaction((tx) => {
      const list = tx.select().from(projects).orderBy(projects.id).all();
      if (!includeCatalog) return ok({ projects: list });
      const classifications = tx.select().from(projectClassifications).all();
      const counts = tx
        .select({
          project_id: sites.project_id,
          site_count: sql<number>`count(distinct ${sites.id})`,
          host_count: count(siteHosts.id),
        })
        .from(sites)
        .leftJoin(siteHosts, eq(siteHosts.site_id, sites.id))
        .groupBy(sites.project_id)
        .all();
      const usage = new Map(counts.map((row) => [row.project_id, row]));
      return ok({
        classifications,
        projects: list.map((p) => ({
          ...p,
          site_count: usage.get(p.id)?.site_count ?? 0,
          host_count: usage.get(p.id)?.host_count ?? 0,
        })),
      });
    });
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
        group_name: d.group_name,
        tags: d.tags,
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
