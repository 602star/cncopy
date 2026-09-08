import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  codePrefix,
  generateCode,
  hashCode,
  isCodeInValidityWindow,
  isCodeUnderLimit,
  normalizeCode,
  scopeMatches,
} from './redeem';
import { RedeemScopeType } from './enums';

test('normalizeCode: uppercase + strip separators', () => {
  assert.equal(normalizeCode('  ab-cd  1234 '), 'ABCD1234');
  assert.equal(normalizeCode('AAAA-BBBB-CCCC'), 'AAAABBBBCCCC');
  assert.equal(normalizeCode(null), '');
  assert.equal(normalizeCode(''), '');
});

test('normalizeCode: 粘贴容错(前缀标签/全角空白)', () => {
  // 中文前缀标签
  assert.equal(normalizeCode('兑换码：ABCD-EFGH-1234'), 'ABCDEFGH1234');
  assert.equal(normalizeCode('激活码：ACD2-F815-7B31'), 'ACD2F8157B31');
  assert.equal(normalizeCode('卡密 ABCD1234'), 'ABCD1234');
  // 全角空格 / 全角横线 / em dash
  assert.equal(normalizeCode('AB\u3000CD\uFF0DEF'), 'ABCDEF');
  assert.equal(normalizeCode('AB\u2014CD\u2013EF'), 'ABCDEF');
  // 换行 / 制表符
  assert.equal(normalizeCode('AB-CD\nEF-12\t34'), 'ABCDEF1234');
  // 前缀 + 全角冒号
  assert.equal(normalizeCode('兑换码： AB\u3000CD '), 'ABCD');
  // 无前缀的纯 hex 不受影响
  assert.equal(normalizeCode('ABCD-EFGH-1234'), 'ABCDEFGH1234');
});

test('generateCode: 128-bit entropy, grouped, no ambiguous chars', () => {
  const a = generateCode();
  const b = generateCode();
  assert.notEqual(a, b, 'two generated codes must differ');
  assert.match(a, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
  assert.equal(a.replace(/-/g, '').length, 32);
});

test('generateCode: custom prefix, uppercased + stripped separators', () => {
  const code = generateCode(16, 'vip');
  assert.match(code, /^VIP-[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
  const code2 = generateCode(16, '2026-promo');
  assert.match(code2, /^2026PROMO-[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
  const code3 = generateCode(16, '');
  assert.match(code3, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
  const code4 = generateCode(16, null);
  assert.match(code4, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
});

test('hashCode: deterministic HMAC, differs by pepper', () => {
  const h1 = hashCode('pepper-a', 'ABCD1234');
  const h2 = hashCode('pepper-a', 'ABCD1234');
  const h3 = hashCode('pepper-b', 'ABCD1234');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.match(h1, /^[0-9a-f]{64}$/);
});

test('codePrefix: first N chars', () => {
  assert.equal(codePrefix('ABCD1234EFGH', 8), 'ABCD1234');
});

test('isCodeInValidityWindow', () => {
  const now = new Date('2026-08-16T00:00:00Z');
  assert.equal(
    isCodeInValidityWindow({ enabled: true, valid_from: null, expires_at: null }, now),
    true,
  );
  assert.equal(
    isCodeInValidityWindow({ enabled: false, valid_from: null, expires_at: null }, now),
    false,
  );
  assert.equal(
    isCodeInValidityWindow(
      { enabled: true, valid_from: new Date('2026-08-17T00:00:00Z'), expires_at: null },
      now,
    ),
    false,
    'not yet valid',
  );
  assert.equal(
    isCodeInValidityWindow(
      { enabled: true, valid_from: null, expires_at: new Date('2026-08-15T00:00:00Z') },
      now,
    ),
    false,
    'expired',
  );
});

test('isCodeUnderLimit', () => {
  assert.equal(isCodeUnderLimit(3, null), true);
  assert.equal(isCodeUnderLimit(3, 5), true);
  assert.equal(isCodeUnderLimit(5, 5), false);
});

test('scopeMatches: site / asset / release / product', () => {
  const target = { siteId: 1, assetId: 10, releaseId: 100, projectId: 1000 };
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.SITE, scope_id: null }, target), true);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.SITE, scope_id: 1 }, target), true);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.SITE, scope_id: 2 }, target), false);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.ASSET, scope_id: 10 }, target), true);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.ASSET, scope_id: 11 }, target), false);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.RELEASE, scope_id: 100 }, target), true);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.PRODUCT, scope_id: 1000 }, target), true);
  assert.equal(scopeMatches({ scope_type: RedeemScopeType.PRODUCT, scope_id: 999 }, target), false);
});
