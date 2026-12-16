import { eq, assetDistributions } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineIdApi, err, notFound, ok } from '@/lib/api';
import { writePan } from '@/lib/pan-write';

export const runtime = 'nodejs';

export const PATCH = defineIdApi({ positive: true, handler: (ctx, id) => writePan(ctx, id) });

/**
 * DELETE /api/pan-distributions/[id]
 * 删除一条网盘(PAN)分发渠道(误建/失效清理)。
 */
export const DELETE = defineIdApi({
  positive: true,
  handler: async ({ db, ip }, id) => {
    const existing = (
      await db.select().from(assetDistributions).where(eq(assetDistributions.id, id)).limit(1)
    )[0];
    if (!existing) return notFound();
    if (existing.type !== 'PAN') return err('only_pan_distribution', 400);

    await db.delete(assetDistributions).where(eq(assetDistributions.id, id)).run();

    await writeAudit({
      action: 'pan_distribution.delete',
      entity_type: 'asset_distribution',
      entity_id: id,
      before: {
        project_id: existing.project_id,
        provider: existing.provider,
        url: existing.url,
        access_code: existing.access_code,
        status: existing.status,
      },
      ip,
    });

    return ok({ ok: true });
  },
});
