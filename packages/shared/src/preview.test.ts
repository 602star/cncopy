import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PREVIEW_TTL_MS,
  previewSecretFromEnv,
  previewClaimsFromToken,
  previewSiteIdFromToken,
  signPreviewToken,
} from './preview';

const SECRET = 'test-secret';

test('sign + verify roundtrip returns siteId', () => {
  const expiresAt = Date.now() + PREVIEW_TTL_MS;
  const token = signPreviewToken(SECRET, 9, expiresAt);
  assert.equal(previewSiteIdFromToken(SECRET, token), 9);
});

test('expired token returns null', () => {
  const token = signPreviewToken(SECRET, 9, Date.now() - 1);
  assert.equal(previewSiteIdFromToken(SECRET, token), null);
});

test('tampered token returns null', () => {
  const token = signPreviewToken(SECRET, 9, Date.now() + PREVIEW_TTL_MS);
  const [siteId, exp, sig] = token.split('.');
  // 篡改 siteId
  assert.equal(previewSiteIdFromToken(SECRET, `8.${exp}.${sig}`), null);
  // 篡改签名
  assert.equal(previewSiteIdFromToken(SECRET, `${siteId}.${exp}.AAAA`), null);
  // 错 secret
  assert.equal(previewSiteIdFromToken('wrong-secret', token), null);
});

test('malformed token returns null', () => {
  assert.equal(previewSiteIdFromToken(SECRET, ''), null);
  assert.equal(previewSiteIdFromToken(SECRET, 'abc'), null);
  assert.equal(previewSiteIdFromToken(SECRET, 'a.b.c.d'), null);
  assert.equal(previewSiteIdFromToken(SECRET, 'x.y.z'), null);
  assert.equal(previewSiteIdFromToken(SECRET, '0.123.abc'), null); // siteId 非正
});

test('previewSecretFromEnv fallback chain', () => {
  assert.equal(previewSecretFromEnv({ PREVIEW_SECRET: 'a' }), 'a');
  assert.equal(previewSecretFromEnv({ TICKET_SIGNING_SECRET: 'b' }), 'b');
  assert.equal(previewSecretFromEnv({}), 'cncopy-dev-preview-secret');
  assert.throws(() =>
    previewSecretFromEnv({ NODE_ENV: 'production' }),
    /PREVIEW_SECRET 未设置/,
  );
});


test('revision preview is pinned and revision tampering invalidates signature', () => {
  const token = signPreviewToken(SECRET, 9, Date.now() + PREVIEW_TTL_MS, 42);
  assert.deepEqual(previewClaimsFromToken(SECRET, token), { siteId: 9, revisionId: 42 });
  assert.equal(previewSiteIdFromToken(SECRET, token), 9);
  assert.equal(previewClaimsFromToken(SECRET, token.replace('.42.', '.43.')), null);
});
