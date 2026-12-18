import { z } from 'zod';
import {
  cardInventory,
  desc,
  downloadAttempts as attempts,
  downloadTickets as tickets,
  eq,
  inArray,
  redeemCodes,
} from '@cncopy/db';
import { hashCode, normalizeCode } from '@cncopy/shared';
import { resolveAppSecret } from '@cncopy/shared/app-secret';
import { defineApi, err, ok } from '@/lib/api';
import { writeAudit } from '@/lib/audit';

export const POST = defineApi({
  body: z.object({ code: z.string().trim().min(1).max(256) }),
  handler: async ({ db, ip }, { code }) => {
    const pepper = resolveAppSecret('redeem');
    if (!pepper) return err('redeem_pepper_unconfigured', 503);
    const hash = hashCode(pepper, normalizeCode(code));
    const row = db
      .select({
        id: redeemCodes.id,
        member_id: redeemCodes.member_id,
        code_prefix: redeemCodes.code_prefix,
        site_id: redeemCodes.site_id,
        batch_id: redeemCodes.batch_id,
        enabled: redeemCodes.enabled,
        used_count: redeemCodes.used_count,
        max_uses: redeemCodes.max_uses,
        valid_from: redeemCodes.valid_from,
        expires_at: redeemCodes.expires_at,
        order_id: cardInventory.order_id,
      })
      .from(redeemCodes)
      .leftJoin(cardInventory, eq(cardInventory.code_id, redeemCodes.id))
      .where(eq(redeemCodes.code_hash, hash))
      .get();
    if (!row) return err('code_not_found', 404, { message: '未找到此兑换码' });
    const list = db
      .select({
        id: tickets.id,
        site_id: tickets.site_id,
        asset_id: tickets.asset_id,
        status: tickets.status,
        created_at: tickets.created_at,
        expires_at: tickets.expires_at,
      })
      .from(tickets)
      .where(eq(tickets.code_id, row.id))
      .orderBy(desc(tickets.id))
      .limit(30)
      .all();
    const history = list.length
      ? db
          .select({
            ticket_id: attempts.ticket_id,
            state: attempts.state,
            outcome: attempts.outcome,
            started_at: attempts.started_at,
            bytes_sent: attempts.bytes_sent,
            refunded: attempts.refunded,
          })
          .from(attempts)
          .where(
            inArray(
              attempts.ticket_id,
              list.map((t) => t.id),
            ),
          )
          .orderBy(desc(attempts.started_at))
          .limit(200)
          .all()
      : [];
    await writeAudit({
      action: 'redeem_code.lookup',
      entity_type: 'redeem_code',
      entity_id: row.id,
      ip,
    });
    return ok({ ...row, tickets: list, attempts: history }, 200, { 'Cache-Control': 'no-store' });
  },
});
