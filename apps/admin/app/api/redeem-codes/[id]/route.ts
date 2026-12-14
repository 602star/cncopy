import { z } from 'zod';
import { eq, redeemCodes } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineIdApi, conflict, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const PATCH = defineIdApi({
  positive: true,
  body: z.union([
    z.object({ enabled: z.boolean() }).strict(),
    z.object({ add_uses: z.number().int().min(1).max(1000000) }).strict(),
    z.object({ extend_days: z.number().int().min(1).max(3650) }).strict(),
  ]),
  handler: async ({ db, ip }, id, change) => {
    const result = db.transaction(
      (tx) => {
        const fields = {
          enabled: redeemCodes.enabled,
          max_uses: redeemCodes.max_uses,
          expires_at: redeemCodes.expires_at,
        };
        const before = tx.select(fields).from(redeemCodes).where(eq(redeemCodes.id, id)).get();
        if (!before) return null;
        const next = { ...before };
        if ('enabled' in change) next.enabled = change.enabled;
        if ('add_uses' in change) {
          if (next.max_uses == null || next.max_uses + change.add_uses > 1000000)
            return '次数不限或超过上限';
          next.max_uses += change.add_uses;
        }
        if ('extend_days' in change) {
          if (!next.expires_at) return '此码没有到期时间';
          next.expires_at = new Date(
            Math.max(Date.now(), +next.expires_at) + change.extend_days * 86400000,
          );
        }
        tx.update(redeemCodes).set(next).where(eq(redeemCodes.id, id)).run();
        return { before, next };
      },
      { behavior: 'immediate' },
    );
    if (!result) return notFound();
    if (typeof result === 'string') return conflict('invalid_adjustment', result);
    await writeAudit({
      action: 'enabled' in change ? 'redeem_code.toggle' : 'redeem_code.adjust',
      entity_type: 'redeem_code',
      entity_id: id,
      before: result.before,
      after: result.next,
      ip,
    });
    return ok({ id, ...result.next });
  },
});
