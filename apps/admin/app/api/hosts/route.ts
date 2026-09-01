import { and, eq, ne } from '@cncopy/db';
import { sites, siteHosts } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { hostCreateSchema } from '@/lib/validation';
import { HostType } from '@cncopy/shared';
import { conflict, created, defineApi, notFound, ok, type ApiDb } from '@/lib/api';

export const runtime = 'nodejs';

async function hasOtherCanonicalPrimary(
  db: ApiDb,
  siteId: number,
  excludeId?: number,
): Promise<boolean> {
  const conds = [
    eq(siteHosts.site_id, siteId),
    eq(siteHosts.host_type, HostType.PRIMARY),
    eq(siteHosts.is_canonical, true),
    eq(siteHosts.enabled, true),
  ];
  if (excludeId !== undefined) conds.push(ne(siteHosts.id, excludeId));
  const rows = await db
    .select({ id: siteHosts.id })
    .from(siteHosts)
    .where(and(...conds))
    .limit(1);
  return rows.length > 0;
}

export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const siteIdRaw = url.searchParams.get('site_id');

    let siteId: number | null = null;
    if (siteIdRaw !== null && siteIdRaw !== '') {
      const n = Number(siteIdRaw);
      if (Number.isInteger(n)) siteId = n;
    }

    const base = db.select().from(siteHosts);
    const list =
      siteId === null
        ? await base.orderBy(siteHosts.id)
        : await base.where(eq(siteHosts.site_id, siteId)).orderBy(siteHosts.id);
    return ok({ hosts: list });
  },
});

export const POST = defineApi({
  body: hostCreateSchema,
  handler: async ({ db, ip }, d) => {
    const site = await db.select({ id: sites.id }).from(sites).where(eq(sites.id, d.site_id)).limit(1);
    if (!site[0]) return notFound('site_not_found');

    if (d.host_type === HostType.PRIMARY && d.is_canonical && d.enabled) {
      if (await hasOtherCanonicalPrimary(db, d.site_id)) {
        return conflict('canonical_primary_exists', '该站点已存在 enabled canonical PRIMARY Host');
      }
    }

    const inserted = await db
      .insert(siteHosts)
      .values({
        site_id: d.site_id,
        hostname: d.hostname,
        host_type: d.host_type,
        is_canonical: d.is_canonical,
        enabled: d.enabled,
      })
      .returning();

    const row = inserted[0];
    if (!row) return { kind: 'error', error: 'insert_failed', status: 500 };

    await writeAudit({
      action: 'host.create',
      entity_type: 'host',
      entity_id: row.id,
      after: row as unknown as Record<string, unknown>,
      ip,
    });

    return created(row);
  },
});
