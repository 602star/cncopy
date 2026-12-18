import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  APP_SECRET_ENV_MAP,
  deriveAppSecret,
  ensureAppSecretFile,
  resolveAppSecret,
  type AppSecretPurpose,
} from './app-secret';
import { previewSecretFromEnv } from './preview';

// 与 Go 网关 config_test.go 共享的固定跨语言对拍向量。
const VECTOR_MASTER = 'cncopy-test-master-secret';
const VECTOR_TICKET_HEX = '1de9dfe0af236c15f03abcea07375a06358520397eac007ccafe2675296f37f9';

describe('app-secret', () => {
  it('matches cross-language HMAC-SHA256 vector for ticket secret', () => {
    assert.equal(deriveAppSecret(VECTOR_MASTER, 'ticket'), VECTOR_TICKET_HEX);
    assert.equal(resolveAppSecret('ticket', { APP_SECRET: VECTOR_MASTER }), VECTOR_TICKET_HEX);
    assert.equal(
      resolveAppSecret('ticket', { APP_SECRET: `  ${VECTOR_MASTER}\n` }),
      VECTOR_TICKET_HEX,
    );
  });

  it('derives distinct 64-char lowercase hex secrets per purpose', () => {
    const purposes = Object.keys(APP_SECRET_ENV_MAP) as AppSecretPurpose[];
    const derived = purposes.map((p) => deriveAppSecret(VECTOR_MASTER, p));
    for (const val of derived) {
      assert.match(val, /^[0-9a-f]{64}$/);
    }
    assert.equal(new Set(derived).size, purposes.length);
  });

  it('prefers explicit secret over APP_SECRET', () => {
    const env = {
      APP_SECRET: VECTOR_MASTER,
      TICKET_SIGNING_SECRET: 'explicit-ticket-secret',
      SESSION_SECRET: 'explicit-session-secret',
    };
    assert.equal(resolveAppSecret('ticket', env), 'explicit-ticket-secret');
    assert.equal(resolveAppSecret('session', env), 'explicit-session-secret');
    assert.equal(resolveAppSecret('redeem', env), deriveAppSecret(VECTOR_MASTER, 'redeem'));
  });

  it('returns undefined when neither explicit nor non-blank APP_SECRET is set', () => {
    assert.equal(resolveAppSecret('ticket', {}), undefined);
    assert.equal(resolveAppSecret('ticket', { APP_SECRET: '   ' }), undefined);
  });

  it('supports previewSecretFromEnv fallback to APP_SECRET in production', () => {
    const prodEnv = { NODE_ENV: 'production', APP_SECRET: VECTOR_MASTER };
    assert.equal(previewSecretFromEnv(prodEnv), deriveAppSecret(VECTOR_MASTER, 'preview'));
  });

  it('auto-generates and persists .app-secret under APP_RUNTIME_DIR without overwriting', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'cncopy-secret-'));
    try {
      const env = { APP_RUNTIME_DIR: tmpDir };
      const first = ensureAppSecretFile(env);
      assert.ok(first);
      assert.match(first, /^[0-9a-f]{64}$/);

      // 二次调用返回相同密钥，不覆盖
      const second = ensureAppSecretFile(env);
      assert.equal(second, first);

      // resolveAppSecret 自动读取落盘密钥并派生
      assert.equal(resolveAppSecret('ticket', env), deriveAppSecret(first, 'ticket'));

      // APP_SECRET_FILE 优先于 APP_RUNTIME_DIR
      const customFile = path.join(tmpDir, 'custom-secret');
      writeFileSync(customFile, `${VECTOR_MASTER}\n`, 'utf8');
      assert.equal(
        resolveAppSecret('ticket', { APP_RUNTIME_DIR: tmpDir, APP_SECRET_FILE: customFile }),
        VECTOR_TICKET_HEX,
      );

      // APP_SECRET 环境变量优先于文件
      assert.equal(
        resolveAppSecret('ticket', { APP_SECRET: VECTOR_MASTER, APP_RUNTIME_DIR: tmpDir }),
        VECTOR_TICKET_HEX,
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
