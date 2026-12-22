import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { clientIp, issueSession, passwordMatches, usernameMatches, SESSION_COOKIE } from '@/lib/auth';
import { isAllowedAdminHost } from '@/lib/admin-host';
import { writeAudit } from '@/lib/audit';
import { writeLoginLog } from '@cncopy/db';
import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { lookupAddress } from '@/lib/geoip';
import {
  checkLocked,
  getThrottleConfig,
  recordLoginFailure,
  recordLoginSuccess,
} from '@/lib/login-throttle';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<NextResponse> {
  // 0. Host 白名单（后台开启后生效）：非白名单 Host 直接 404。
  const h = await headers();
  if (!(await isAllowedAdminHost(h.get('host')))) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const ip = clientIp(request) ?? 'unknown';
  const userAgent = request.headers.get('user-agent');
  const { maxAttempts, lockoutMs } = await getThrottleConfig();

  // 1. 锁定期间直接拒绝（此时尚未解析凭据，不记登录日志）。
  const retryAfter = checkLocked(ip);
  if (retryAfter !== null) {
    return NextResponse.json({ error: 'locked', retry_after_seconds: retryAfter }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === 'string' ? body.username : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  // 2. 账号 + 密码校验（禁止短路：始终执行 bcrypt 校验，消除用户名枚举计时侧信道）。
  const [userOk, passOk] = await Promise.all([
    usernameMatches(username),
    passwordMatches(password),
  ]);
  if (!userOk || !passOk) {
    const locked = recordLoginFailure(ip, maxAttempts, lockoutMs);
    const status = locked ? 'lockout' : 'fail';
    const address = await lookupAddress(ip, request.headers);

    await writeAudit({
      action: locked ? 'auth.login.lockout' : 'auth.login.fail',
      entity_type: 'system',
      ip,
      actor: 'anonymous',
    });
    await writeLoginLog(createDb(getPool()), {
      username,
      ip,
      address,
      status,
      userAgent,
      message: locked ? '连续失败触发锁定' : '用户名或密码错误',
    });

    if (locked) {
      return NextResponse.json(
        { error: 'locked', retry_after_seconds: Math.ceil(lockoutMs / 1000) },
        { status: 429 },
      );
    }
    return NextResponse.json({ error: 'invalid_credentials' }, { status: 401 });
  }

  // 3. 成功：清计数 + 审计 + 登录日志 + 签发会话。
  recordLoginSuccess(ip);
  const address = await lookupAddress(ip, request.headers);
  await writeAudit({ action: 'auth.login.success', entity_type: 'system', ip, actor: username });
  await writeLoginLog(createDb(getPool()), {
    username,
    ip,
    address,
    status: 'success',
    userAgent,
  });

  const { token, expiresAt } = await issueSession({
    ip,
    userAgent,
  });

  const isHttps =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https' ||
    request.url.startsWith('https://');
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    expires: new Date(expiresAt),
  });
  return res;
}
