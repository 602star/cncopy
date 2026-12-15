import { z } from 'zod';
import { and, members, eq, redeemCodes } from '@cncopy/db';
import { writeAudit, writeAuditInTransaction } from '@/lib/audit';
import { defineIdApi, conflict, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const PATCH = defineIdApi({
  positive: true,
  body: z.union([
    z
      .object({
        member_id: z.number().int().positive(),
        current_email: z.string().trim().max(254).email(),
        target_email: z.string().trim().max(254).email().nullable(),
        reason: z.string().trim().min(2).max(160),
      })
      .strict(),
    z.object({ enabled: z.boolean() }).strict(),
    z.object({ add_uses: z.number().int().min(1).max(1000000) }).strict(),
    z.object({ extend_days: z.number().int().min(1).max(3650) }).strict(),
  ]),
  handler: async ({ db, ip }, id, change) => {
    if ('member_id' in change) {
      const result = db.transaction(
        (tx) => {
          const code = tx
            .select({ site: redeemCodes.site_id, member: redeemCodes.member_id })
            .from(redeemCodes)
            .where(eq(redeemCodes.id, id))
            .get();
          if (!code || code.member !== change.member_id) return '绑定信息已变化，请刷新列表';
          const lookup = (email: string) =>
            tx
              .select({ id: members.id })
              .from(members)
              .where(and(eq(members.site_id, code.site), eq(members.email, email.toLowerCase())))
              .get()?.id;
          if (lookup(change.current_email) !== code.member) return '原账号核验失败';
          const target = change.target_email ? lookup(change.target_email) : null;
          if (target === undefined || target === code.member) return '请填写本站已登录过的其他邮箱';
          tx.update(redeemCodes).set({ member_id: target }).where(eq(redeemCodes.id, id)).run();
          writeAuditInTransaction(tx, {
            action: target ? 'redeem_code.rebind' : 'redeem_code.unbind',
            entity_type: 'redeem_code',
            entity_id: id,
            before: { member_id: code.member },
            after: { member_id: target, reason: change.reason },
            ip,
          });
          return { id, member_id: target };
        },
        { behavior: 'immediate' },
      );
      return typeof result === 'string' ? conflict('binding_conflict', result) : ok(result);
    }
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
