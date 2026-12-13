import { inArray, sites } from '@cncopy/db';
import { SiteStatus } from '@cncopy/shared';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** POST /api/sites/batch-status — 批量启用/停用站点。body: { ids: number[], status: 'ACTIVE' | 'DISABLED' } */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as { ids?: unknown; status?: unknown } | null;
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((v): v is number => Number.isInteger(v) && (v as number) > 0)
      : [];
    const status = body?.status;

    if (ids.length === 0) {
      return err('validation_failed', 400, { message: 'ids 必须为非空数组' });
    }
    if (status !== SiteStatus.ACTIVE && status !== SiteStatus.DISABLED) {
      return err('validation_failed', 400, { message: 'status 必须为 ACTIVE 或 DISABLED' });
    }
    if (ids.length > 200) {
      return err('validation_failed', 400, { message: '单次最多批量操作 200 个站点' });
    }

    const updated = await db
      .update(sites)
      .set({ status })
      .where(inArray(sites.id, ids))
      .returning({ id: sites.id, domain: sites.domain, status: sites.status });

    await writeAudit({
      action: 'site.batch_status',
      entity_type: 'site',
      after: { ids, status, count: updated.length },
      ip,
    });

    return ok({ updated: updated.length, ids: updated.map((r) => r.id) });
  },
});
