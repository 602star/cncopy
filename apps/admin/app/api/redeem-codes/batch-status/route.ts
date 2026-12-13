import { inArray, redeemCodes } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** POST /api/redeem-codes/batch-status — 批量启用/禁用兑换码。body: { ids: number[], enabled: boolean } */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as { ids?: unknown; enabled?: unknown } | null;
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((v): v is number => Number.isInteger(v) && (v as number) > 0)
      : [];
    const enabled = body?.enabled;

    if (ids.length === 0) {
      return err('validation_failed', 400, { message: 'ids 必须为非空数组' });
    }
    if (typeof enabled !== 'boolean') {
      return err('validation_failed', 400, { message: 'enabled 必须为布尔值' });
    }
    if (ids.length > 500) {
      return err('validation_failed', 400, { message: '单次最多批量操作 500 个兑换码' });
    }

    const updated = await db
      .update(redeemCodes)
      .set({ enabled })
      .where(inArray(redeemCodes.id, ids))
      .returning({ id: redeemCodes.id });

    await writeAudit({
      action: 'redeem_code.batch_status',
      entity_type: 'redeem_code',
      after: { ids, enabled, count: updated.length },
      ip,
    });

    return ok({ updated: updated.length, ids: updated.map((r) => r.id) });
  },
});
