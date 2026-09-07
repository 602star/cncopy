import { readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createDb, createPool, projects, siteHosts, sites } from '@cncopy/db';
import { HostType, ProjectStatus, SiteStatus } from '@cncopy/shared';
import { exportSiteBundle, importSiteBundle, serializeSiteBundle, validateSiteBundle } from './index';
import { contentFilePath, writeSiteContentFile } from './io';
import type { SiteBundle } from './schema';

/**
 * site-bundle 运行时验收(§9.2)。
 *
 * 覆盖:
 *  - 手工种子源站 → export → import(临时 DB) → export 往返一致;
 *  - 新站默认 DRAFT;
 *  - 导出的 bundle 可再次通过 validate;
 *  - 清理临时内容目录。
 *
 * 用法: pnpm --filter @cncopy/site-bundle verify:site-bundle
 */

const SLUG = 'sb-verify-site';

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

function sourceBundle(): SiteBundle {
  return {
    schema_version: 1,
    kind: 'cncopy.site-bundle',
    meta: { exported_at: null, source_domain: null, source_site_id: null, generator: 'cli' },
    project: {
      key: 'sb-verify',
      name: 'Verify Project',
      github_owner: 'verify-owner',
      github_repo: 'verify-repo',
      official_url: 'https://example.com/verify',
      license_name: 'Apache-2.0',
      authorization_expires_at: '2027-01-01T00:00:00.000Z',
      authorization_note: '验证授权说明',
      github_visibility: 'PUBLIC',
      source_auth_mode: 'NONE',
    },
    site: {
      domain: 'sb-verify.cn',
      www_domain: 'www.sb-verify.cn',
      download_domain: 'dl.sb-verify.cn',
      slug: SLUG,
      name_zh: '验收测试站',
      brand_name: 'Verify',
      locale: 'zh-CN',
      logo_url: null,
      theme: { primary: '#0f766e' },
      seo: { allow_gptbot: true, description: '验收描述' },
      analytics: {},
      status: 'ACTIVE',
    },
    hosts: [
      { hostname: 'sb-verify.cn', host_type: HostType.PRIMARY, is_canonical: true, enabled: true },
      { hostname: 'www.sb-verify.cn', host_type: HostType.ALIAS, is_canonical: false, enabled: true },
      { hostname: 'dl.sb-verify.cn', host_type: HostType.DOWNLOAD, is_canonical: false, enabled: true },
    ],
    content: {
      home: { heroTitle: '验收标题', heroSubtitle: '副标题', heroImage: '', features: [{ title: '特性', body: '说明' }] },
      download: { intro: '下载引导', notes: ['注意'], purchaseUrl: '' },
      install: { intro: '安装', steps: [{ title: '步骤', body: '内容' }] },
      faq: [{ q: '问题', a: '回答' }],
      about: { title: '关于本站', intro: '', body: '介绍' },
      privacy: { title: '隐私政策', intro: '', body: '隐私' },
      contact: { title: '联系我们', intro: '', email: 'verify@example.cn', note: '' },
      articles: [],
      releaseSummaries: [],
    },
  };
}

async function main(): Promise<void> {
  const results: Array<{ check: string; ok: boolean; detail: string }> = [];
  const check = (name: string, ok: boolean, detail: string): void => {
    results.push({ check: name, ok, detail });
  };

  const b = sourceBundle();

  // --- 源 DB:手工种子 project + site + hosts + content ---
  const src = createPool(':memory:');
  applyMigrations(src);
  const srcDb = createDb(src);

  const [proj] = await srcDb
    .insert(projects)
    .values({
      key: b.project.key,
      name: b.project.name,
      github_owner: b.project.github_owner,
      github_repo: b.project.github_repo,
      official_url: b.project.official_url,
      license_name: b.project.license_name,
      authorization_expires_at: b.project.authorization_expires_at ? new Date(b.project.authorization_expires_at) : null,
      authorization_note: b.project.authorization_note,
      github_visibility: b.project.github_visibility,
      source_auth_mode: b.project.source_auth_mode,
      status: ProjectStatus.ACTIVE,
    })
    .returning({ id: projects.id });
  const [site] = await srcDb
    .insert(sites)
    .values({
      project_id: proj!.id,
      domain: b.site.domain,
      slug: b.site.slug,
      www_domain: b.site.www_domain,
      download_domain: b.site.download_domain,
      name_zh: b.site.name_zh,
      brand_name: b.site.brand_name,
      locale: b.site.locale,
      logo_url: b.site.logo_url,
      theme_json: b.site.theme,
      seo_json: b.site.seo,
      analytics_json: b.site.analytics,
      status: SiteStatus.ACTIVE,
    })
    .returning({ id: sites.id });
  for (const h of b.hosts) {
    await srcDb.insert(siteHosts).values({
      site_id: site!.id,
      hostname: h.hostname,
      host_type: h.host_type,
      is_canonical: h.is_canonical,
      enabled: h.enabled,
    });
  }
  writeSiteContentFile(SLUG, b.content);

  // --- export(源 DB) ---
  const exported = await exportSiteBundle(srcDb, { domain: b.site.domain }, 'cli');
  check('export-source-domain', exported.site.domain === b.site.domain, `domain=${exported.site.domain}`);
  check('export-source-hosts', exported.hosts.length === b.hosts.length, `hosts=${exported.hosts.length}`);

  // --- import(临时 DB) ---
  const dst = createPool(':memory:');
  applyMigrations(dst);
  const dstDb = createDb(dst);
  const imported = importSiteBundle(dstDb, exported, { onConflict: 'error' });
  check('import-creates-site', imported.created_site === true, `site_id=${imported.site_id}`);
  check('import-creates-project', imported.created_project === true, `project_id=${imported.project_id}`);

  // --- export(临时 DB) ---
  const reexported = await exportSiteBundle(dstDb, { siteId: imported.site_id }, 'cli');
  check('roundtrip-project-key', reexported.project.key === b.project.key, reexported.project.key);
  check('roundtrip-project-auth', reexported.project.authorization_expires_at === b.project.authorization_expires_at, reexported.project.authorization_expires_at ?? 'null');
  check('roundtrip-site-domain', reexported.site.domain === b.site.domain, reexported.site.domain);
  check('roundtrip-site-slug', reexported.site.slug === b.site.slug, reexported.site.slug ?? 'null');
  check('roundtrip-theme', JSON.stringify(reexported.site.theme) === JSON.stringify(b.site.theme), JSON.stringify(reexported.site.theme));
  check('roundtrip-seo', JSON.stringify(reexported.site.seo) === JSON.stringify(b.site.seo), JSON.stringify(reexported.site.seo));
  check('roundtrip-hosts', JSON.stringify(reexported.hosts) === JSON.stringify(b.hosts), `hosts=${reexported.hosts.length}`);
  check('roundtrip-content', JSON.stringify(reexported.content) === JSON.stringify(b.content), 'content');
  check('new-site-status-draft', reexported.site.status === 'DRAFT', `status=${reexported.site.status}`);

  const v = validateSiteBundle(reexported);
  check('reexported-bundle-valid', v.ok, v.ok ? 'ok' : JSON.stringify(v.errors));

  // 序列化确定性:同源对象两次序列化字节一致。
  const s1 = serializeSiteBundle(reexported);
  const s2 = serializeSiteBundle(reexported);
  check('serialize-deterministic', s1 === s2, `bytes=${s1.length}`);

  // --- 清理 ---
  src.close();
  dst.close();
  rmSync(path.dirname(contentFilePath(SLUG)), { recursive: true, force: true });

  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify({ event: 'site_bundle_acceptance', total: results.length, failed: failed.length }),
  );
  for (const r of results) {
    console.log(JSON.stringify(r));
  }
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
