import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = 'file::memory:';

import { SETTINGS_KEYS } from '@cncopy/db';
import { getPool } from './db';
import { getAllSettings, getBoolSetting, getIntSetting, getSetting, setSettings } from './settings';

function ensureTables(pool: ReturnType<typeof getPool>): void {
  pool
    .prepare(
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL
      )`,
    )
    .run();
}

before(() => {
  ensureTables(getPool());
});

test('getSetting 对缺失键回退默认值', async () => {
  assert.equal(await getSetting(SETTINGS_KEYS.AUDIT_RETENTION_DAYS), '90');
});

test('setSettings 写入后可读回', async () => {
  await setSettings({ [SETTINGS_KEYS.LOGIN_LOCKOUT_MINUTES]: '30' });
  assert.equal(await getSetting(SETTINGS_KEYS.LOGIN_LOCKOUT_MINUTES), '30');
});

test('getIntSetting / getBoolSetting 解析', async () => {
  await setSettings({
    [SETTINGS_KEYS.SESSION_TTL_HOURS]: '24',
    [SETTINGS_KEYS.BACKUP_ENABLED]: 'true',
  });
  assert.equal(await getIntSetting(SETTINGS_KEYS.SESSION_TTL_HOURS), 24);
  assert.equal(await getBoolSetting(SETTINGS_KEYS.BACKUP_ENABLED), true);
});

test('getAllSettings 合并默认值', async () => {
  const all = await getAllSettings();
  assert.equal(all[SETTINGS_KEYS.AUDIT_RETENTION_DAYS], '90');
  assert.ok(SETTINGS_KEYS.PASSWORD_HASH in all);
});
