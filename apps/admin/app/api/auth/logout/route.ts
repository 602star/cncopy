import { NextResponse } from 'next/server';
import { readCookie, SESSION_COOKIE, sidFromToken } from '@/lib/auth';
import { revokeSession } from '@/lib/sessions';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<NextResponse> {
  // 撤销当前会话（best-effort，即使 token 已失效也不影响登出）。
  try {
    const sid = sidFromToken(readCookie(request, SESSION_COOKIE));
    if (sid) await revokeSession(sid);
  } catch {
    // 忽略撤销失败。
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    expires: new Date(0),
  });
  return res;
}
