import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSiteBundle, parseSiteBundle } from './validate';
import type { SiteBundle } from './schema';

/**
 * schema 校验单测(§4.1 / §4.5):
 *  - 合法 bundle 通过;
 *  - 拒绝未知字段(顶层/嵌套)、错误枚举、缺字段、版本不匹配。
 */

function validBundle(): SiteBundle {
  return {
    schema_version: 1,
    kind: 'cncopy.site-bundle',
    meta: { exported_at: null, source_domain: null, source_site_id: null, generator: 'ai' },
    project: {
      key: 'demo',
      name: 'Demo',
      github_owner: 'owner',
      github_repo: 'repo',
      official_url: 'https://example.com',
      license_name: 'MIT',
      authorization_expires_at: null,
      authorization_note: null,
      github_visibility: 'PUBLIC',
      source_auth_mode: 'NONE',
    },
    site: {
      domain: 'demo.cn',
      www_domain: 'www.demo.cn',
      download_domain: 'dl.demo.cn',
      slug: 'demo',
      name_zh: '示例站',
      brand_name: 'Demo',
      locale: 'zh-CN',
      logo_url: null,
      theme: {},
      seo: {},
      analytics: {},
      status: 'DRAFT',
    },
    hosts: [{ hostname: 'demo.cn', host_type: 'PRIMARY', is_canonical: true, enabled: true }],
    content: {
      home: { heroTitle: '标题', heroSubtitle: '副标题', heroImage: '', features: [{ title: '特性', body: '说明' }] },
      download: { intro: '下载', notes: [], purchaseUrl: '' },
      install: { intro: '安装', steps: [] },
      faq: [{ q: '问题', a: '回答' }],
      about: { title: '关于本站', intro: '', body: '' },
      privacy: { title: '隐私政策', intro: '', body: '' },
      contact: { title: '联系我们', intro: '', email: '', note: '' },
      articles: [],
      releaseSummaries: [],
    },
  };
}

test('valid bundle passes validation', () => {
  const r = validateSiteBundle(validBundle());
  assert.equal(r.ok, true);
});

test('rejects unknown top-level field', () => {
  const b = validBundle() as unknown as Record<string, unknown>;
  b.extra = true;
  const r = validateSiteBundle(b);
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.errors.some((e) => e.path === '(root)' || e.message.includes('extra')));
});

test('rejects unknown nested content field', () => {
  const b = structuredClone(validBundle());
  (b.content.home as unknown as Record<string, unknown>).extra = true;
  const r = validateSiteBundle(b);
  assert.equal(r.ok, false);
});

test('rejects wrong enum value', () => {
  const b = structuredClone(validBundle());
  b.project.github_visibility = 'BOGUS' as never;
  const r = validateSiteBundle(b);
  assert.equal(r.ok, false);
});

test('rejects missing required field', () => {
  const b = structuredClone(validBundle());
  delete (b.project as unknown as Record<string, unknown>).name;
  const r = validateSiteBundle(b);
  assert.equal(r.ok, false);
});

test('rejects schema_version mismatch', () => {
  const b = structuredClone(validBundle());
  (b as unknown as Record<string, unknown>).schema_version = 2;
  const r = validateSiteBundle(b);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.errors[0]?.path, 'schema_version');
});

test('parseSiteBundle throws on invalid input', () => {
  assert.throws(() => parseSiteBundle({ schema_version: 1, kind: 'nope' }), /校验失败/);
});
