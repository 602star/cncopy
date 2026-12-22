import { eq, projects, sites } from '@cncopy/db';
import { getActiveDemoSite } from '@/lib/demo-site';
import { writeAudit } from '@/lib/audit';
import { siteCreateSchema } from '@/lib/validation';
import { created, defineApi, notFound, ok } from '@/lib/api';

import { projectColumns } from '@/lib/project-columns';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const projectIdRaw = url.searchParams.get('project_id');

    let projectId: number | null = null;
    if (projectIdRaw !== null && projectIdRaw !== '') {
      const n = Number(projectIdRaw);
      if (Number.isInteger(n)) projectId = n;
    }

    const base = url.searchParams.get('view') === 'options'
      ? db.select({
          id: sites.id, project_id: sites.project_id, name_zh: sites.name_zh,
          domain: sites.domain, brand_name: sites.brand_name, slug: sites.slug,
          www_domain: sites.www_domain, download_domain: sites.download_domain,
        }).from(sites)
      : db.select().from(sites);
    const list =
      projectId === null
        ? await base.orderBy(sites.id)
        : await base.where(eq(sites.project_id, projectId)).orderBy(sites.id);
    if (url.searchParams.get('include') === 'projects') {
      const summaries = await db.select(projectColumns).from(projects).orderBy(projects.id);
      return ok({ sites: list, projects: summaries, demoSite: getActiveDemoSite() });
    }
    return ok({ sites: list });
  },
});

export const POST = defineApi({
  body: siteCreateSchema,
  handler: async ({ db, ip }, d) => {
    const project = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, d.project_id))
      .limit(1);
    if (!project[0]) return notFound('project_not_found');

    const inserted = await db
      .insert(sites)
      .values({
        project_id: d.project_id,
        domain: d.domain,
        slug: d.slug ?? null,
        www_domain: d.www_domain ?? null,
        download_domain: d.download_domain ?? null,
        name_zh: d.name_zh ?? null,
        brand_name: d.brand_name ?? null,
        locale: d.locale,
        announcement: d.announcement ?? null,
        logo_url: d.logo_url ?? null,
        theme_json: d.theme_json,
        seo_json: d.seo_json,
      })
      .returning();

    const row = inserted[0];
    if (!row) return { kind: 'error', error: 'insert_failed', status: 500 };

    await writeAudit({
      action: 'site.create',
      entity_type: 'site',
      entity_id: row.id,
      after: row as unknown as Record<string, unknown>,
      ip,
    });

    return created(row);
  },
});
