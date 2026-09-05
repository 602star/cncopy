import { z } from 'zod';
import { clientIp, readCookie, SESSION_COOKIE, sidFromToken } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { listSessions, revokeAllSessions, revokeSessionById, sidHash } from '@/lib/sessions';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revoke'), id: z.number().int().positive() }),
  z.object({ action: z.literal('revoke_all') }),
]);

/** GET — 列出全部会话（含当前会话标识）。 */
export const GET = defineApi({
  handler: async ({ request }) => {
    const sid = sidFromToken(readCookie(request, SESSION_COOKIE));
    const currentSidHash = sid ? sidHash(sid) : null;
    const sessions = await listSessions();
    return ok({ sessions, currentSidHash });
  },
});

/** POST — 撤销单个会话，或撤销除当前外的全部会话。 */
export const POST = defineApi({
  handler: async ({ request, ip: _ip }) => {
    const body = await request.json().catch(() => null);
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) {
      return err('validation_failed', 400, { message: '参数不合法' });
    }

    if (parsed.data.action === 'revoke') {
      await revokeSessionById(parsed.data.id);
      await writeAudit({
        action: 'auth.session.revoke',
        entity_type: 'system',
        ip: clientIp(request),
        entity_id: parsed.data.id,
      });
    } else {
      const sid = sidFromToken(readCookie(request, SESSION_COOKIE));
      await revokeAllSessions(sid ?? undefined);
      await writeAudit({ action: 'auth.session.revoke_all', entity_type: 'system', ip: clientIp(request) });
    }

    return ok({ ok: true });
  },
});
