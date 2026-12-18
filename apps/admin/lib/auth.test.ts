import { deployment, siteOrigin } from './deployment';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

// 必须在任何 getPool() 调用前注入测试环境（getPool 为惰性单例）。
process.env.SESSION_SECRET = 'test-session-secret';
process.env.DATABASE_URL = 'file::memory:';

import { SETTINGS_KEYS } from '@cncopy/db';
import { getPool } from './db';
import { hashPassword, issueSession, passwordMatches, sidFromToken, verifySession } from './auth';
import { revokeSession } from './sessions';
import { setSettings } from './settings';

function ensureTables(pool: ReturnType<typeof getPool>): void {
  pool
    .prepare(
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL
      )`,
    )
    .run();
  pool
    .prepare(
      `CREATE TABLE IF NOT EXISTS admin_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sid_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        ip_hash TEXT,
        user_agent TEXT,
        revoked_at INTEGER
      )`,
    )
    .run();
}

before(() => {
  ensureTables(getPool());
});

test('密码哈希写入 DB 后，新密码可用、旧密码失效', async () => {
  const hash = await hashPassword('new-secret-123');
  await setSettings({ [SETTINGS_KEYS.PASSWORD_HASH]: hash });

  assert.equal(await passwordMatches('new-secret-123'), true);
  assert.equal(await passwordMatches('wrong-password'), false);
});

test('无 DB 哈希时回退 ADMIN_PASSWORD 环境变量', async () => {
  process.env.ADMIN_PASSWORD = 'env-secret';
  await setSettings({ [SETTINGS_KEYS.PASSWORD_HASH]: '' });

  assert.equal(await passwordMatches('env-secret'), true);
  assert.equal(await passwordMatches('nope'), false);
});

test('无 DB 哈希且未配 ADMIN_PASSWORD 时回退初始密码 admin', async () => {
  delete process.env.ADMIN_PASSWORD;
  await setSettings({ [SETTINGS_KEYS.PASSWORD_HASH]: '' });

  assert.equal(await passwordMatches('admin'), true);
  assert.equal(await passwordMatches('admin123456'), false);
});

test('会话签发→校验通过→撤销后失效', async () => {
  const { token } = await issueSession({ ip: '1.2.3.4', userAgent: 'unit-test' });

  assert.equal(await verifySession(token), true);

  const sid = sidFromToken(token);
  assert.ok(sid, 'token 应可提取 sid');
  await revokeSession(sid as string);

  assert.equal(await verifySession(token), false);
});

test('非法 / 篡改 token 校验失败', async () => {
  assert.equal(await verifySession(null), false);
  assert.equal(await verifySession('not-a-token'), false);
  assert.equal(await verifySession('abc.9999999999999.tampered'), false);
});

test('测试环境显式标识，前台非默认端口仅覆盖同域名站点', () => {
  const host = '192.168.1.2';
  const origin = 'https://' + host + ':3000';
  const config = deployment(host, 'test', origin + '/');
  assert.equal(config.label, '测试');
  assert.equal(siteOrigin(host, config.webOrigin), origin);
  assert.equal(siteOrigin('other.example', config.webOrigin), 'https://other.example');
  assert.equal(deployment(host).label, '内网');
  assert.equal(deployment(host, 'test', 'https://x:y@site.test').webOrigin, null);
});
