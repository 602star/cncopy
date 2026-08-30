import { NextResponse } from 'next/server';
import { z } from 'zod';
import { SETTINGS_KEYS, SENSITIVE_SETTING_KEYS } from '@cncopy/db';
import { clientIp, isAuthenticated } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { getAllSettings, setSettings } from '@/lib/settings';

export const runtime = 'nodejs';

const ALL_KEYS = new Set<string>(Object.values(SETTINGS_KEYS));
const SENSITIVE = new Set<string>(SENSITIVE_SETTING_KEYS);
const PASSWORD_KEY = SETTINGS_KEYS.PASSWORD_HASH;
const WEBHOOK_URL_KEY = SETTINGS_KEYS.ALERT_WEBHOOK_URL;

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 敏感值脱敏返回（密码哈希 / Webhook URL 置空）。 */
function mask(entries: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    out[k] = SENSITIVE.has(k) ? '' : v;
  }
  return out;
}

const putBodySchema = z.object({
  settings: z.record(z.string(), z.string()),
});

/** GET — 读取全部设置（敏感项脱敏）。 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const entries = await getAllSettings();
  return NextResponse.json({ settings: mask(entries) });
}

/**
 * PUT — 批量更新设置。
 *  - 密码哈希必须走 /api/settings/password，此处忽略；
 *  - alert.webhook_url 传空字符串表示「保持不变」；
 *  - 其余键按原值写入；未知键拒绝。
 */
export async function PUT(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = putBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'validation_failed', message: '设置格式不正确' }, { status: 400 });
  }

  const entries = parsed.data.settings;
  const unknown = Object.keys(entries).filter((k) => !ALL_KEYS.has(k));
  if (unknown.length > 0) {
    return NextResponse.json(
      { error: 'validation_failed', message: `未知设置项: ${unknown.join(', ')}` },
      { status: 400 },
    );
  }

  const toWrite: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    if (k === PASSWORD_KEY) continue;
    if (k === WEBHOOK_URL_KEY && v === '') continue;
    toWrite[k] = v;
  }

  if (Object.keys(toWrite).length > 0) {
    await setSettings(toWrite);
  }
  await writeAudit({
    action: 'settings.update',
    entity_type: 'system',
    ip: clientIp(request),
    after: mask(toWrite),
  });
  return NextResponse.json({ ok: true });
}
