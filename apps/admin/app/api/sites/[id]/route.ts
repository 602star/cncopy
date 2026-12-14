import { eq } from '@cncopy/db';
import { sites } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { siteUpdateSchema } from '@/lib/validation';
import { defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineIdApi({
  handler: async ({ db }, id) => {
    const rows = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
    const row = rows[0];
    if (!row) return notFound();
    return ok(row);
  },
});

export const PATCH = defineIdApi({
  body: siteUpdateSchema,
  handler: async ({ db, ip }, id, d) => {
    const existing = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
    const before = existing[0];
    if (!before) return notFound();

    await db
      .update(sites)
      .set({
        ...(d.domain !== undefined ? { domain: d.domain } : {}),
        ...(d.www_domain !== undefined ? { www_domain: d.www_domain ?? null } : {}),
        ...(d.download_domain !== undefined ? { download_domain: d.download_domain ?? null } : {}),
        ...(d.name_zh !== undefined ? { name_zh: d.name_zh ?? null } : {}),
        ...(d.brand_name !== undefined ? { brand_name: d.brand_name ?? null } : {}),
        ...(d.locale !== undefined ? { locale: d.locale } : {}),
        ...(d.announcement !== undefined ? { announcement: d.announcement } : {}),
        ...(d.logo_url !== undefined ? { logo_url: d.logo_url ?? null } : {}),
        ...(d.theme_json !== undefined ? { theme_json: d.theme_json } : {}),
        ...(d.seo_json !== undefined ? { seo_json: d.seo_json } : {}),
        ...(d.analytics_json !== undefined ? { analytics_json: d.analytics_json } : {}),
        ...(d.status !== undefined ? { status: d.status } : {}),
        updated_at: new Date(),
      })
      .where(eq(sites.id, id));

    const updated = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
    const after = updated[0];
    if (!after) return notFound();

    await writeAudit({
      action: 'site.update',
      entity_type: 'site',
      entity_id: id,
      before: before as unknown as Record<string, unknown>,
      after: after as unknown as Record<string, unknown>,
      ip,
    });

    return ok(after);
  },
});
