import { eq, redeemCodes } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineIdApi, err, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** PATCH /api/redeem-codes/[id] — 启用/禁用单个兑换码。 */
export const PATCH = defineIdApi({
  positive: true,
  handler: async ({ db, request, ip }, id) => {
    const body = await request.json().catch(() => null);
    const enabled = (body as { enabled?: unknown } | null)?.enabled;
    if (typeof enabled !== 'boolean') {
      return err('validation_failed', 400, { message: 'enabled 必须为布尔值' });
    }

    const existing = await db.select().from(redeemCodes).where(eq(redeemCodes.id, id)).limit(1);
    if (!existing[0]) return notFound();

    const updated = await db
      .update(redeemCodes)
      .set({ enabled })
      .where(eq(redeemCodes.id, id))
      .returning();

    const row = updated[0];
    if (!row) return notFound();

    await writeAudit({
      action: 'redeem_code.toggle',
      entity_type: 'redeem_code',
      entity_id: id,
      before: { enabled: existing[0].enabled },
      after: { enabled: row.enabled },
      ip,
    });

    return ok(row);
  },
});
