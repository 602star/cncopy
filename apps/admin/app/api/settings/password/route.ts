import { NextResponse } from 'next/server';
import { z } from 'zod';
import { SETTINGS_KEYS } from '@cncopy/db';
import {
  hashPassword,
  passwordMatches,
  readCookie,
  SESSION_COOKIE,
  sidFromToken,
} from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok, rawResponse } from '@/lib/api';
import {
  checkLocked,
  getThrottleConfig,
  recordLoginFailure,
  recordLoginSuccess,
} from '@/lib/login-throttle';
import { revokeAllSessions } from '@/lib/sessions';
import { setSettings } from '@/lib/settings';

export const runtime = 'nodejs';

const bodySchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: z.string().min(8, '新密码至少 8 位').max(128, '新密码最长 128 位'),
});

/** POST — 修改管理员密码（DB 哈希为准，修改成功后吊销其余所有活跃会话）。 */
export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const clientAddr = ip ?? 'unknown';
    const throttleKey = `pwd-change:${clientAddr}`;
    const retryAfter = checkLocked(throttleKey);
    if (retryAfter !== null) {
      return rawResponse(
        NextResponse.json(
          { error: 'locked', message: '尝试过于频繁，请稍后再试', retry_after_seconds: retryAfter },
          { status: 429 },
        ),
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return err('validation_failed', 400, { message: '新密码至少 8 位，最长 128 位' });
    }

    const { currentPassword, newPassword } = parsed.data;
    if (!(await passwordMatches(currentPassword))) {
      const { maxAttempts, lockoutMs } = await getThrottleConfig();
      recordLoginFailure(throttleKey, maxAttempts, lockoutMs);
      return err('invalid_current_password', 401, { message: '当前密码不正确' });
    }

    recordLoginSuccess(throttleKey);
    const hash = await hashPassword(newPassword);
    await setSettings({ [SETTINGS_KEYS.PASSWORD_HASH]: hash });

    const currentSid = sidFromToken(readCookie(request, SESSION_COOKIE));
    await revokeAllSessions(currentSid ?? undefined);

    await writeAudit({
      action: 'auth.password.change',
      entity_type: 'system',
      ip: clientAddr,
    });
    return ok({ ok: true });
  },
});
