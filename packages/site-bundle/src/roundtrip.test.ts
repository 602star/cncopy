import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createDb, createPool } from '@cncopy/db';
import { exportSiteBundle, importSiteBundle, serializeSiteBundle, SiteBundleConflictError } from './index';
import { contentFilePath } from './io';
import type { SiteBundle } from './schema';

/**
 * 导出/导入 round-trip 单测(§4.2 / §4.3 / §4.4):
 *  - export → import → export 逐字段一致;
 *  - 重复导入(update 模式)幂等;
 *  - error 模式重复 domain 报冲突;
 *  - 序列化格式稳定(2 空格缩进 + 末尾换行 + 固定键序)。
 */

const SLUG = 'sb-roundtrip-test';

function applyMigrations(db: ReturnType<typeof createPool>): void {
  const dir = path.resolve(process.cwd(), '..', 'db', 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(path.join(dir, file), 'utf8');
    const statements = sql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) db.exec(stmt);
  }
}

function makeBundle(): SiteBundle {
  return {
    schema_version: 1,
    kind: 'cncopy.site-bundle',
    meta: { exported_at: null, source_domain: null, source_site_id: null, generator: 'cli' },
    project: {
      key: 'rt-project',
      name: 'Roundtrip Project',
      github_owner: 'rt-owner',
      github_repo: 'rt-repo',
      official_url: 'https://example.com/rt',
      license_name: 'MIT',
      authorization_expires_at: '2027-01-01T00:00:00.000Z',
      authorization_note: '内部授权说明',
      github_visibility: 'PUBLIC',
      source_auth_mode: 'NONE',
    },
    site: {
      domain: 'rt.example.cn',
      www_domain: 'www.rt.example.cn',
      download_domain: 'dl.rt.example.cn',
      slug: SLUG,
      name_zh: '往返测试站',
      brand_name: 'Roundtrip',
      locale: 'zh-CN',
      logo_url: null,
      theme: { primary: '#111111' },
      seo: { allow_gptbot: false, description: '测试描述' },
      analytics: { umami_website_id: 'abc' },
      status: 'ACTIVE',
    },
    hosts: [
      { hostname: 'rt.example.cn', host_type: 'PRIMARY', is_canonical: true, enabled: true },
      { hostname: 'www.rt.example.cn', host_type: 'ALIAS', is_canonical: false, enabled: true },
      { hostname: 'dl.rt.example.cn', host_type: 'DOWNLOAD', is_canonical: false, enabled: true },
    ],
    content: {
      home: { heroTitle: '测试标题', heroSubtitle: '副标题', heroImage: '', features: [{ title: '特性', body: '说明' }] },
      download: { intro: '下载引导', notes: ['注意'], purchaseUrl: '' },
      install: { intro: '安装', steps: [{ title: '步骤', body: '内容' }] },
      faq: [{ q: '问题', a: '回答' }],
      about: { title: '关于本站', intro: '', body: '介绍' },
      privacy: { title: '隐私政策', intro: '', body: '隐私' },
      contact: { title: '联系我们', intro: '', email: 'a@b.cn', note: '' },
      articles: [],
      releaseSummaries: [],
    },
  };
}

function cleanupContent(): void {
  rmSync(path.dirname(contentFilePath(SLUG)), { recursive: true, force: true });
}

test('export → import → export round-trips fields', async (t) => {
  t.after(cleanupContent);

  const pool = createPool(':memory:');
  try {
    applyMigrations(pool);
    const db = createDb(pool);

    const source = makeBundle();
    const imported = importSiteBundle(db, source, { onConflict: 'error' });
    assert.equal(imported.created_project, true);
    assert.equal(imported.created_site, true);

    const re = await exportSiteBundle(db, { siteId: imported.site_id }, 'cli');

    // 非确定性字段:meta 导出时间/来源 id,以及导入新站默认 DRAFT 的 status。
    assert.equal(re.project.key, source.project.key);
    assert.equal(re.project.name, source.project.name);
    assert.equal(re.project.github_owner, source.project.github_owner);
    assert.equal(re.project.github_repo, source.project.github_repo);
    assert.equal(re.project.official_url, source.project.official_url);
    assert.equal(re.project.license_name, source.project.license_name);
    assert.equal(re.project.authorization_expires_at, source.project.authorization_expires_at);
    assert.equal(re.project.authorization_note, source.project.authorization_note);
    assert.equal(re.project.github_visibility, source.project.github_visibility);
    assert.equal(re.project.source_auth_mode, source.project.source_auth_mode);

    assert.equal(re.site.domain, source.site.domain);
    assert.equal(re.site.www_domain, source.site.www_domain);
    assert.equal(re.site.download_domain, source.site.download_domain);
    assert.equal(re.site.slug, source.site.slug);
    assert.equal(re.site.name_zh, source.site.name_zh);
    assert.equal(re.site.brand_name, source.site.brand_name);
    assert.equal(re.site.locale, source.site.locale);
    assert.equal(re.site.logo_url, source.site.logo_url);
    assert.deepEqual(re.site.theme, source.site.theme);
    assert.deepEqual(re.site.seo, source.site.seo);
    assert.deepEqual(re.site.analytics, source.site.analytics);
    assert.equal(re.site.status, 'DRAFT'); // 新站默认 DRAFT

    assert.deepEqual(re.hosts, source.hosts);
    assert.deepEqual(re.content, source.content);
  } finally {
    pool.close();
  }
});

test('repeat import with update mode is idempotent', (t) => {
  t.after(cleanupContent);

  const pool = createPool(':memory:');
  try {
    applyMigrations(pool);
    const db = createDb(pool);

    const first = importSiteBundle(db, makeBundle(), { onConflict: 'error' });
    const before=pool.prepare('select count(*) n from site_content_revisions').get();
    const second = importSiteBundle(db, makeBundle(), { onConflict: 'update' });

    assert.deepEqual(pool.prepare('select count(*) n from site_content_revisions').get(),before);
    const other=makeBundle();other.project.key='another';other.site.name_zh='错误归属';
    assert.throws(()=>importSiteBundle(db,other,{onConflict:'update'}),/归属/);
    assert.equal(second.site_id, first.site_id);
    assert.equal(second.project_id, first.project_id);
    assert.equal(second.created_project, false);
    assert.equal(second.created_site, false);
  } finally {
    pool.close();
  }
});

test('error mode rejects duplicate domain', (t) => {
  t.after(cleanupContent);

  const pool = createPool(':memory:');
  try {
    applyMigrations(pool);
    const db = createDb(pool);

    importSiteBundle(db, makeBundle(), { onConflict: 'error' });
    assert.throws(() => importSiteBundle(db, makeBundle(), { onConflict: 'error' }), SiteBundleConflictError);
  } finally {
    pool.close();
  }
});

test('serialization is deterministic in formatting', () => {
  const s = serializeSiteBundle(makeBundle());
  assert.ok(s.startsWith('{\n  "schema_version": 1,\n  "kind": "cncopy.site-bundle"'), '固定键序 + 2 空格缩进');
  assert.ok(s.endsWith('}\n'), '末尾换行');
});


test('update import stages draft and export defaults to published DB content', async (t) => {
  t.after(cleanupContent);
  const pool = createPool(':memory:');
  try {
    applyMigrations(pool);
    const db = createDb(pool);
    const bundle = makeBundle();
    const first = importSiteBundle(db, bundle);
    bundle.content.home.heroTitle = '仅草稿可见';
    importSiteBundle(db, bundle, { onConflict: 'update' });
    const count=()=>pool.prepare('select count(*) n from site_content_revisions').get();
    const before=count();
    importSiteBundle(db,bundle,{onConflict:'update'});
    assert.deepEqual(count(),before);
    bundle.content.home.heroTitle='不能覆盖';
    assert.throws(()=>importSiteBundle(db,bundle,{onConflict:'update'}),/草稿/);
    assert.equal((await exportSiteBundle(db, { siteId: first.site_id })).content.home.heroTitle, '测试标题');
    assert.equal((await exportSiteBundle(db, { siteId: first.site_id, draft: true })).content.home.heroTitle, '仅草稿可见');
  } finally { pool.close(); }
});
