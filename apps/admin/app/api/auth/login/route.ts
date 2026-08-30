import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { clientIp, issueSession, passwordMatches, usernameMatches, SESSION_COOKIE } from '@/lib/auth';
import { isAllowedAdminHost } from '@/lib/admin-host';
import { writeAudit } from '@/lib/audit';
import {
  checkLocked,
  getThrottleConfig,
  recordLoginFailure,
  recordLoginSuccess,
} from '@/lib/login-throttle';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<NextResponse> {
  // 0. Host 白名单：非白名单 Host 直接 404，防止多域名下被任意域名调用登录接口。
  const h = await headers();
  if (!isAllowedAdminHost(h.get('host'))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const ip = clientIp(request) ?? 'unknown';
  const { maxAttempts, lockoutMs } = await getThrottleConfig();

  // 1. 锁定期间直接拒绝。
  const retryAfter = checkLocked(ip);
  if (retryAfter !== null) {
    return NextResponse.json({ error: 'locked', retry_after_seconds: retryAfter }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === 'string' ? body.username : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  // 2. 账号 + 密码校验（统一 401，避免用户名枚举）。
  if (!(await usernameMatches(username)) || !(await passwordMatches(password))) {
    const locked = recordLoginFailure(ip, maxAttempts, lockoutMs);
    await writeAudit({
      action: locked ? 'auth.login.lockout' : 'auth.login.fail',
      entity_type: 'system',
      ip,
      actor: 'anonymous',
    });
    if (locked) {
      return NextResponse.json(
        { error: 'locked', retry_after_seconds: Math.ceil(lockoutMs / 1000) },
        { status: 429 },
      );
    }
    return NextResponse.json({ error: 'invalid_credentials' }, { status: 401 });
  }

  // 3. 成功：清计数 + 审计 + 签发会话。
  recordLoginSuccess(ip);
  await writeAudit({ action: 'auth.login.success', entity_type: 'system', ip, actor: username });

  const { token, expiresAt } = await issueSession({
    ip,
    userAgent: request.headers.get('user-agent'),
  });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(expiresAt),
  });
  return res;
}
