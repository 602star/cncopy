import { test, expect } from '@playwright/test';
import { ADMIN_BASE_URL, adminCookieHeader, adminJson, getDemoSite } from './helpers';

/**
 * 用例:站点定义包(Site Bundle)导入导出 —— 导出 demo 站 → 改写成新站后导入即建站
 * → 新站默认 DRAFT → 重复导入冲突 409 → onConflict=update 覆盖 → 再导出内容往返一致。
 *
 * 覆盖此前缺失的站点交付回归面:bundle 的 schema 门禁、自然键冲突语义(决不部分写入)、
 * 「导入即可建站」,以及「导出→导入→再导出」的内容可复刻性。
 *
 * 注意:导入会把内容写入 `content/sites/<slug>/site-content.json`(产品既有行为),
 * 故用例把 slug 改成唯一值,避免覆盖 demo 站内容。
 */

interface BundleShape {
  schema_version: number;
  kind: string;
  meta: { generator: string; source_domain: string | null; source_site_id: number | null };
  project: { key: string; name: string } & Record<string, unknown>;
  site: { domain: string; slug: string | null; brand_name: string | null } & Record<string, unknown>;
  hosts: Array<{ hostname: string; host_type: string; is_canonical: boolean; enabled: boolean }>;
  content: { home: { heroTitle: string } } & Record<string, unknown>;
}

test.describe('站点定义包导入导出', () => {
  test('导出 → 导入建站(DRAFT)→ 冲突 409 → update 覆盖 → 内容往返一致', async ({ request }) => {
    const cookie = await adminCookieHeader(request);
    const info = await getDemoSite(request, cookie);
    const uniq = Date.now().toString(36);

    // --- 1. 导出 demo 站:附件下载 + 严格 schema ---
    const exportRes = await request.fetch(`${ADMIN_BASE_URL}/api/sites/${info.siteId}/export`, {
      headers: { cookie },
    });
    expect(exportRes.status()).toBe(200);
    expect(exportRes.headers()['content-disposition']).toContain('.site-bundle.json');
    const demo = (await exportRes.json()) as BundleShape;

    expect(demo.schema_version).toBe(1);
    expect(demo.kind).toBe('cncopy.site-bundle');
    expect(demo.meta.generator).toBe('admin');
    expect(demo.meta.source_site_id).toBe(info.siteId);
    expect(demo.site.domain).toBe('demo.example.cn');
    expect(demo.hosts.length).toBeGreaterThan(0);

    // --- 2. 改写为新站:project.key / site.domain / slug / 全部 hostname 换唯一值
    //        (hostname 是 upsert 自然键,保留原值会把 demo 站域名抢走) ---
    const domain = `e2e-bundle-${uniq}.example.cn`;
    const slug = `e2e-bundle-${uniq}`;
    const bundle: BundleShape = {
      ...demo,
      project: { ...demo.project, key: slug, name: `E2E Bundle ${uniq}` },
      site: { ...demo.site, domain, slug, brand_name: '打包站-' + uniq,
        www_domain: 'www.' + domain, download_domain: 'dl.' + domain },
      // 开发库附加的 localhost 和 127.0.0.1 不是新站的公开域名。
      hosts: demo.hosts.filter(h => h.host_type !== 'PRIMARY' || h.is_canonical).map(h => ({
        ...h,
        hostname: h.host_type === 'PRIMARY' ? domain :
          (h.host_type === 'DOWNLOAD' ? 'dl.' : 'www.') + domain,
      })),
    };
    const invalid = await adminJson(request, 'POST', '/api/sites/import', cookie, {
      bundle: { ...bundle, hosts: bundle.hosts.filter(h => h.host_type !== 'PRIMARY') },
    });
    expect(invalid.status).toBe(400);

    // --- 3. 导入即建站:201,同时新建 project 与 site ---
    const imported = await adminJson<{
      site_id: number;
      project_id: number;
      domain: string;
      created_site: boolean;
      created_project: boolean;
    }>(request, 'POST', '/api/sites/import', cookie, { bundle });
    expect(imported.status, JSON.stringify(imported.body)).toBe(201);
    expect(imported.body.domain).toBe(domain);
    expect(imported.body.created_site).toBe(true);
    expect(imported.body.created_project).toBe(true);

    // --- 4. 新站默认 DRAFT(不自动上线) ---
    const list = await adminJson<{ sites: Array<{ id: number; domain: string; status: string }> }>(
      request,
      'GET',
      '/api/sites',
      cookie,
    );
    const created = list.body.sites.find((s) => s.domain === domain);
    expect(created, '导入后应能在站点列表查到新站').toBeTruthy();
    expect(created?.id).toBe(imported.body.site_id);
    expect(created?.status).toBe('DRAFT');

    // --- 5. 重复导入默认冲突:409,且不产生第二个站点 ---
    const conflict = await adminJson<{ error: string }>(
      request,
      'POST',
      '/api/sites/import',
      cookie,
      { bundle },
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('conflict');

    const afterConflict = await adminJson<{ sites: Array<{ domain: string }> }>(
      request,
      'GET',
      '/api/sites',
      cookie,
    );
    expect(afterConflict.body.sites.filter((s) => s.domain === domain)).toHaveLength(1);

    // --- 6. onConflict=update:覆盖可编辑字段,不再新建站点 ---
    const updated = await adminJson<{ site_id: number; created_site: boolean }>(
      request,
      'POST',
      '/api/sites/import',
      cookie,
      { bundle, onConflict: 'update' },
    );
    expect(updated.status, JSON.stringify(updated.body)).toBe(201);
    expect(updated.body.created_site).toBe(false);
    expect(updated.body.site_id).toBe(imported.body.site_id);

    // --- 7. 再导出新站:bundle 可复刻(域名为文件名、内容往返一致) ---
    const reExportRes = await request.fetch(
      `${ADMIN_BASE_URL}/api/sites/${imported.body.site_id}/export`,
      { headers: { cookie } },
    );
    expect(reExportRes.status()).toBe(200);
    expect(reExportRes.headers()['content-disposition']).toContain(
      `${domain}.site-bundle.json`,
    );
    const roundtrip = (await reExportRes.json()) as BundleShape;
    expect(roundtrip.site.domain).toBe(domain);
    expect(roundtrip.site.slug).toBe(slug);
    expect(roundtrip.project.key).toBe(slug);
    expect(roundtrip.content.home.heroTitle).toBe(bundle.content.home.heroTitle);
    expect(roundtrip.hosts.map((h) => h.hostname).sort()).toEqual(
      bundle.hosts.map((h) => h.hostname).sort(),
    );

    // 未登录不得导出/导入(租户数据不可越权读取)。
    const anonExport = await request.get(`${ADMIN_BASE_URL}/api/sites/${info.siteId}/export`);
    expect(anonExport.status()).toBe(401);
  });
});
