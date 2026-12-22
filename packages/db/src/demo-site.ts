import type { createPool } from './client';
import { DEFAULT_SETTINGS, SETTINGS_KEYS } from './settings';

export const DEMO_SITE_NAME = 'CnCopy 示范中文站';

/**
 * 判断当前是否应对未匹配 Host 回退展示内置示范测试站：
 * 仅当 `web.demo_site_enabled` 为开启且库内尚无 ACTIVE 正式站点时返回 true。
 */
export function shouldServeDemoSite(pool: ReturnType<typeof createPool>): boolean {
  try {
    const settingRow = pool
      .prepare<string[], { value: string }>('SELECT value FROM settings WHERE key = ? LIMIT 1')
      .get(SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED);
    const raw = (settingRow?.value ?? DEFAULT_SETTINGS[SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED])
      .trim()
      .toLowerCase();
    const enabled = raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
    if (!enabled) return false;

    const activeSite = pool
      .prepare<[], { ok: number }>("SELECT 1 AS ok FROM sites WHERE status = 'ACTIVE' LIMIT 1")
      .get();
    return !activeSite;
  } catch {
    return false;
  }
}
