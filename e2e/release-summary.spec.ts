import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { ADMIN_BASE_URL, adminCookieHeader, getDemoSite, pageWithAdminSession } from './helpers';

test('摘要在版本详情可保存、发布，并阻止连带发布其他草稿', async ({ request, page }) => {
  const cookie = await adminCookieHeader(request);
  const demo = await getDemoSite(request, cookie);
  const headers = { cookie, 'Content-Type': 'application/json' };
  const stamp = Date.now();
  const site = await (await request.post(`${ADMIN_BASE_URL}/api/sites`, { headers,
    data: { project_id: demo.projectId, domain: `summary-${stamp}.example.cn`, slug: `e2e-bundle-summary-${stamp}` } })).json();
  const release = await (await request.post(`${ADMIN_BASE_URL}/api/releases`, { headers,
    data: { project_id: demo.projectId, tag: `summary-${stamp}`, body: 'Fix download failures.' } })).json();
  const base = `${ADMIN_BASE_URL}/api/releases/${release.id}/summary`;
  let targets = await (await request.get(base, { headers })).json();
  let target = targets.sites.find((s: { id: number }) => s.id === site.id);
  let result = await request.put(base, { headers, data: { siteId: site.id, version: target.version,
    summary: '修复下载失败问题。', sourceHash: createHash('sha256').update('Fix download failures.').digest('hex'), publish: true } });
  expect(result.status()).toBe(200);
  let editor = await (await request.get(`${ADMIN_BASE_URL}/api/sites/${site.id}/content?mode=editor`, { headers })).json();
  expect(editor.published.releaseSummaries.find((s: { tag: string }) => s.tag === release.tag).summary).toBe('修复下载失败问题。');
  const changed = structuredClone(editor.content); changed.home.heroTitle = '不能连带发布';
  await request.put(`${ADMIN_BASE_URL}/api/sites/${site.id}/content`, { headers, data: { content: changed, version: editor.version } });
  targets = await (await request.get(base, { headers })).json();
  target = targets.sites.find((s: { id: number }) => s.id === site.id);
  result = await request.put(base, { headers, data: { siteId: site.id, version: target.version,
    summary: '新摘要', sourceHash: target.sourceHash, publish: true } });
  expect(result.status()).toBe(409);
  result = await request.put(base, { headers, data: { siteId: site.id, version: target.version,
    summary: '新摘要', sourceHash: target.sourceHash, publish: false } });
  expect(result.status()).toBe(200);
  editor = await (await request.get(`${ADMIN_BASE_URL}/api/sites/${site.id}/content?mode=editor`, { headers })).json();
  expect(editor.content.home.heroTitle).toBe('不能连带发布');
  expect(editor.published.home.heroTitle).not.toBe('不能连带发布');
  await pageWithAdminSession(page, request);
  await page.goto(`${ADMIN_BASE_URL}/releases`);
  const row = page.getByRole('row').filter({ hasText: release.tag });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '详情' }).click();
  await expect(page.getByRole('heading', { name: '中文更新摘要' })).toBeVisible();
  await expect(page.getByRole('button', { name: '发布摘要', exact: true })).toBeVisible();
});
