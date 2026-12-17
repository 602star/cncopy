import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  redeemContact,
  isSafeHttpUrl,
  isShowablePan,
  resolveGithubRedirectUrl,
  resolvePanRedirectUrl,
} from './redirect';
import { DistributionStatus, DistributionType } from './enums';

test('isSafeHttpUrl: accepts plain https URL', () => {
  assert.equal(isSafeHttpUrl('https://github.com/owner/repo/releases/download/v1/app.exe'), true);
});

test('isSafeHttpUrl: accepts http URL', () => {
  assert.equal(isSafeHttpUrl('http://mirror.example.com/app.dmg'), true);
});

test('isSafeHttpUrl: trims surrounding whitespace', () => {
  assert.equal(isSafeHttpUrl('  https://example.com/a  '), true);
});

test('isSafeHttpUrl: rejects empty / null / non-string', () => {
  assert.equal(isSafeHttpUrl(''), false);
  assert.equal(isSafeHttpUrl('   '), false);
  assert.equal(isSafeHttpUrl(null), false);
  assert.equal(isSafeHttpUrl(undefined), false);
  assert.equal(isSafeHttpUrl(123 as unknown as string), false);
});

test('isSafeHttpUrl: rejects non-http schemes (javascript/data/mailto/file)', () => {
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('mailto:user@example.com'), false);
  assert.equal(isSafeHttpUrl('file:///etc/passwd'), false);
});

test('isSafeHttpUrl: rejects protocol-relative URL', () => {
  assert.equal(isSafeHttpUrl('//evil.example.com/x'), false);
});

test('isSafeHttpUrl: rejects URL with userinfo credentials', () => {
  assert.equal(isSafeHttpUrl('https://user:pass@example.com/x'), false);
  assert.equal(isSafeHttpUrl('https://token@example.com/x'), false);
});

test('isSafeHttpUrl: rejects malformed URL', () => {
  assert.equal(isSafeHttpUrl('not a url'), false);
});

test('resolveGithubRedirectUrl: prefers safe distribution url', () => {
  const target = resolveGithubRedirectUrl({
    browserDownloadUrl: 'https://github.com/o/r/releases/download/v1/a.exe',
    githubDistributionUrl: 'https://mirror.example.com/a.exe',
  });
  assert.equal(target, 'https://mirror.example.com/a.exe');
});

test('resolveGithubRedirectUrl: falls back to asset direct url when distribution unsafe', () => {
  const target = resolveGithubRedirectUrl({
    browserDownloadUrl: 'https://github.com/o/r/releases/download/v1/a.exe',
    githubDistributionUrl: 'javascript:alert(1)',
  });
  assert.equal(target, 'https://github.com/o/r/releases/download/v1/a.exe');
});

test('resolveGithubRedirectUrl: returns null when both unsafe', () => {
  assert.equal(
    resolveGithubRedirectUrl({ browserDownloadUrl: 'javascript:x', githubDistributionUrl: null }),
    null,
  );
});

test('resolvePanRedirectUrl: allows READY PAN with safe url', () => {
  const target = resolvePanRedirectUrl({
    type: DistributionType.PAN,
    status: DistributionStatus.READY,
    url: 'https://pan.baidu.com/s/abc',
  });
  assert.equal(target, 'https://pan.baidu.com/s/abc');
});

test('resolvePanRedirectUrl: allows AUTH_REQUIRED PAN with safe url', () => {
  const target = resolvePanRedirectUrl({
    type: DistributionType.PAN,
    status: DistributionStatus.AUTH_REQUIRED,
    url: 'https://pan.quark.cn/s/xyz',
  });
  assert.equal(target, 'https://pan.quark.cn/s/xyz');
});

test('resolvePanRedirectUrl: rejects non-PAN type', () => {
  assert.equal(
    resolvePanRedirectUrl({
      type: DistributionType.GITHUB,
      status: DistributionStatus.READY,
      url: 'https://example.com/a',
    }),
    null,
  );
});

test('resolvePanRedirectUrl: rejects non-ready status', () => {
  for (const status of [
    DistributionStatus.PENDING,
    DistributionStatus.INVALID,
    DistributionStatus.DISABLED,
  ]) {
    assert.equal(
      resolvePanRedirectUrl({
        type: DistributionType.PAN,
        status,
        url: 'https://example.com/a',
      }),
      null,
    );
  }
});

test('resolvePanRedirectUrl: rejects unsafe url', () => {
  assert.equal(
    resolvePanRedirectUrl({
      type: DistributionType.PAN,
      status: DistributionStatus.READY,
      url: 'javascript:alert(1)',
    }),
    null,
  );
});

test('resolvePanRedirectUrl: rejects missing url', () => {
  assert.equal(
    resolvePanRedirectUrl({
      type: DistributionType.PAN,
      status: DistributionStatus.READY,
      url: null,
    }),
    null,
  );
});

test('isShowablePan: matches READY / AUTH_REQUIRED only', () => {
  assert.equal(isShowablePan({ type: DistributionType.PAN, status: DistributionStatus.READY }), true);
  assert.equal(
    isShowablePan({ type: DistributionType.PAN, status: DistributionStatus.AUTH_REQUIRED }),
    true,
  );
  assert.equal(
    isShowablePan({ type: DistributionType.PAN, status: DistributionStatus.PENDING }),
    false,
  );
  assert.equal(
    isShowablePan({ type: DistributionType.PAN, status: DistributionStatus.DISABLED }),
    false,
  );
  assert.equal(isShowablePan({ type: DistributionType.GITHUB, status: DistributionStatus.READY }), false);
});

test('异常购买链接和邮箱回退到站内求助', () => {
  assert.deepEqual(redeemContact('111111', 'a@b.cn?cc=x@y.cn'), {purchaseUrl: undefined, email: undefined});
  assert.deepEqual(redeemContact(' https://shop.test ', ' help@site.cn '), {
    purchaseUrl: 'https://shop.test', email: 'help@site.cn',
  });
});
