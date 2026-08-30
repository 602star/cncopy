import { NextResponse } from 'next/server';
import { z } from 'zod';
import { clientIp, isAuthenticated, readCookie, SESSION_COOKIE, sidFromToken } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import {
  listSessions,
  revokeAllSessions,
  revokeSessionById,
  sidHash,
} from '@/lib/sessions';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** GET — 列出全部会话（含当前会话标识）。 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const sid = sidFromToken(readCookie(request, SESSION_COOKIE));
  const currentSidHash = sid ? sidHash(sid) : null;
  const sessions = await listSessions();

  return NextResponse.json({ sessions, currentSidHash });
}

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revoke'), id: z.number().int().positive() }),
  z.object({ action: z.literal('revoke_all') }),
]);

/** POST — 撤销单个会话，或撤销除当前外的全部会话。 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'validation_failed', message: '参数不合法' }, { status: 400 });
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

  return NextResponse.json({ ok: true });
}
