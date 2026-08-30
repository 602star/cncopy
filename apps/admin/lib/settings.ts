import { DEFAULT_SETTINGS, eq, settings, type SettingsKey } from '@cncopy/db';
import { createDb } from '@cncopy/db';
import { getPool } from './db';

/**
 * 系统设置读取辅助（V2）。
 *
 * 读取时以 settings 表为准，缺失项回退 DEFAULT_SETTINGS；
 * 写入由 api/settings 路由调用（含审计）。
 */

export async function getAllSettings(): Promise<Record<string, string>> {
  const db = createDb(getPool());
  const rows = await db.select().from(settings);
  const merged: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows) merged[row.key] = row.value;
  return merged;
}

export async function getSetting(key: SettingsKey): Promise<string> {
  const db = createDb(getPool());
  const rows = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  const row = rows[0];
  return row ? row.value : (DEFAULT_SETTINGS[key] ?? '');
}

export async function getIntSetting(key: SettingsKey): Promise<number> {
  const raw = await getSetting(key);
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number(DEFAULT_SETTINGS[key] ?? 0);
}

export async function getBoolSetting(key: SettingsKey): Promise<boolean> {
  const raw = (await getSetting(key)).trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
}

/** 批量 upsert 设置（由设置 API 在鉴权 + 审计后调用）。 */
export async function setSettings(entries: Record<string, string>): Promise<void> {
  const db = createDb(getPool());
  for (const [key, value] of Object.entries(entries)) {
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updated_at: new Date() } });
  }
}
