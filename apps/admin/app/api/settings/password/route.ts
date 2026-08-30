import { NextResponse } from 'next/server';
import { z } from 'zod';
import { SETTINGS_KEYS } from '@cncopy/db';
import { clientIp, hashPassword, isAuthenticated, passwordMatches } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { setSettings } from '@/lib/settings';

export const runtime = 'nodejs';

const bodySchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: z.string().min(8, '新密码至少 8 位').max(128, '新密码最长 128 位'),
});

/** POST — 修改管理员密码（DB 哈希为准）。 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', message: '新密码至少 8 位，最长 128 位' },
      { status: 400 },
    );
  }

  const { currentPassword, newPassword } = parsed.data;
  if (!(await passwordMatches(currentPassword))) {
    return NextResponse.json(
      { error: 'invalid_current_password', message: '当前密码不正确' },
      { status: 401 },
    );
  }

  const hash = await hashPassword(newPassword);
  await setSettings({ [SETTINGS_KEYS.PASSWORD_HASH]: hash });
  await writeAudit({
    action: 'auth.password.change',
    entity_type: 'system',
    ip: clientIp(request),
  });
  return NextResponse.json({ ok: true });
}
