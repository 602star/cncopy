import { and, eq, ne } from '@cncopy/db';
import { siteHosts } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { hostUpdateSchema } from '@/lib/validation';
import { HostType } from '@cncopy/shared';
import { conflict, defineIdApi, notFound, ok, type ApiDb } from '@/lib/api';

export const runtime = 'nodejs';

async function hasOtherCanonicalPrimary(db: ApiDb, siteId: number, excludeId: number): Promise<boolean> {
  const rows = await db
    .select({ id: siteHosts.id })
    .from(siteHosts)
    .where(
      and(
        eq(siteHosts.site_id, siteId),
        eq(siteHosts.host_type, HostType.PRIMARY),
        eq(siteHosts.is_canonical, true),
        eq(siteHosts.enabled, true),
        ne(siteHosts.id, excludeId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export const GET = defineIdApi({
  handler: async ({ db }, id) => {
    const rows = await db.select().from(siteHosts).where(eq(siteHosts.id, id)).limit(1);
    const row = rows[0];
    if (!row) return notFound();
    return ok(row);
  },
});

export const PATCH = defineIdApi({
  body: hostUpdateSchema,
  handler: async ({ db, ip }, id, d) => {
    const existing = await db.select().from(siteHosts).where(eq(siteHosts.id, id)).limit(1);
    const before = existing[0];
    if (!before) return notFound();

    const effectiveType = d.host_type ?? before.host_type;
    const effectiveCanonical = d.is_canonical ?? before.is_canonical;
    const effectiveEnabled = d.enabled ?? before.enabled;
    if (effectiveType === HostType.PRIMARY && effectiveCanonical && effectiveEnabled) {
      if (await hasOtherCanonicalPrimary(db, before.site_id, id)) {
        return conflict('canonical_primary_exists', '该站点已存在另一个 enabled canonical PRIMARY Host');
      }
    }

    await db
      .update(siteHosts)
      .set({
        ...(d.hostname !== undefined ? { hostname: d.hostname } : {}),
        ...(d.host_type !== undefined ? { host_type: d.host_type } : {}),
        ...(d.is_canonical !== undefined ? { is_canonical: d.is_canonical } : {}),
        ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
      })
      .where(eq(siteHosts.id, id));

    const updated = await db.select().from(siteHosts).where(eq(siteHosts.id, id)).limit(1);
    const after = updated[0];
    if (!after) return notFound();

    await writeAudit({
      action: 'host.update',
      entity_type: 'host',
      entity_id: id,
      before: before as unknown as Record<string, unknown>,
      after: after as unknown as Record<string, unknown>,
      ip,
    });

    return ok(after);
  },
});

export const DELETE = defineIdApi({
  positive: true,
  handler: async ({ db, ip }, id) => {
    const existing = await db.select().from(siteHosts).where(eq(siteHosts.id, id)).limit(1);
    const before = existing[0];
    if (!before) return notFound();

    // 校验 canonical 不孤悬:若删除的是站点唯一 enabled canonical PRIMARY,拒绝删除。
    if (before.host_type === HostType.PRIMARY && before.is_canonical && before.enabled) {
      if (!(await hasOtherCanonicalPrimary(db, before.site_id, id))) {
        return conflict(
          'canonical_primary_required',
          '该域名是站点唯一的主域名,不可删除(请先添加或指定另一个主域名)',
        );
      }
    }

    await db.delete(siteHosts).where(eq(siteHosts.id, id));

    await writeAudit({
      action: 'host.delete',
      entity_type: 'host',
      entity_id: id,
      before: before as unknown as Record<string, unknown>,
      ip,
    });

    return ok({ ok: true });
  },
});
