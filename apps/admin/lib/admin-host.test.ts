import { before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = 'file::memory:';

import { SETTINGS_KEYS } from '@cncopy/db';
import { getPool } from './db';
import { setSettings } from './settings';
import { buildAdminHostAllowlist, isAllowedAdminHost, parseHostList } from './admin-host';

before(() => {
  getPool()
    .prepare(
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL
      )`,
    )
    .run();
});

beforeEach(async () => {
  delete process.env.ADMIN_HOST;
  await setSettings({
    [SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST_ENABLED]: 'false',
    [SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST]: '',
  });
});

test('新部署默认关闭 Host 白名单，允许任意域名与 IP 访问后台', async () => {
  assert.equal(await isAllowedAdminHost('192.168.1.10:3457'), true);
  assert.equal(await isAllowedAdminHost('admin.example.com'), true);
  assert.equal(await isAllowedAdminHost('localhost:3457'), true);
});

test('开启 Host 白名单后，仅放行本机、后台配置及 ADMIN_HOST 环境变量', async () => {
  process.env.ADMIN_HOST = 'env-admin.example.com';
  await setSettings({
    [SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST_ENABLED]: 'true',
    [SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST]: 'admin.example.com:3457, 10.0.0.5',
  });

  assert.equal(await isAllowedAdminHost('localhost:3457'), true);
  assert.equal(await isAllowedAdminHost('127.0.0.1:3457'), true);
  assert.equal(await isAllowedAdminHost('admin.example.com'), true);
  assert.equal(await isAllowedAdminHost('10.0.0.5:3457'), true);
  assert.equal(await isAllowedAdminHost('env-admin.example.com'), true);
  assert.equal(await isAllowedAdminHost('unlisted.example.com'), false);
  assert.equal(await isAllowedAdminHost('203.0.113.9:3457'), false);
});

test('parseHostList 与 buildAdminHostAllowlist 正确规范化多分隔符输入', () => {
  assert.deepEqual(parseHostList(' Admin.Example.COM:3457,\n10.0.0.1  '), [
    'admin.example.com',
    '10.0.0.1',
  ]);
  const set = buildAdminHostAllowlist('panel.test', 'legacy.test');
  assert.equal(set.has('localhost'), true);
  assert.equal(set.has('panel.test'), true);
  assert.equal(set.has('legacy.test'), true);
});
