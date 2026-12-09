import { test, expect } from '@playwright/test';
import { ADMIN_BASE_URL, WEB_BASE_URL, adminCookieHeader, getDemoSite, pageWithAdminSession } from './helpers';

test('内容：草稿隔离、固定版本预览、发布、冲突与回滚', async ({ request, page }) => {
  const cookie = await adminCookieHeader(request);
  const demo = await getDemoSite(request, cookie);
  const headers = { cookie, 'Content-Type': 'application/json' };
  const created = await request.post(`${ADMIN_BASE_URL}/api/sites`, { headers,
    data: { project_id: demo.projectId, domain: `workflow-${Date.now()}.example.cn`, slug: `e2e-bundle-workflow-${Date.now()}` } });
  expect(created.status()).toBe(201);
  const site = await created.json();
  const url = `${ADMIN_BASE_URL}/api/sites/${site.id}/content`;
  const baseline = await (await request.get(`${url}?mode=editor`, { headers })).json();
  const content = structuredClone(baseline.content);
  content.home.heroTitle = `草稿独有标题-${Date.now()}`;
  content.articles = [{ slug: 'private-draft', title: '未发布教程', description: '草稿', body: '不能进入公开搜索', keywords: [], publishedAt: '' }];
  const saved = await request.put(url, { headers, data: { content, version: baseline.version } });
  expect(saved.status()).toBe(200);
  const draft = await saved.json();
  expect((await (await request.get(url, { headers })).json()).home.heroTitle).not.toBe(content.home.heroTitle);
  const conflict = await request.put(url, { headers, data: { content, version: baseline.version } });
  expect(conflict.status()).toBe(409);
  const token = await (await request.post(`${ADMIN_BASE_URL}/api/preview-token`, { headers,
    data: { siteId: site.id, revisionId: draft.draftRevisionId } })).json();
  await page.goto(`${WEB_BASE_URL}/?preview=${encodeURIComponent(token.token)}`);
  await expect(page.getByRole('heading', { name: content.home.heroTitle })).toBeVisible();
  const response = await page.reload();
  expect(response?.headers()['cache-control']).toContain('no-store');
  expect(response?.headers()['x-robots-tag']).toContain('noindex');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  // 草稿改动后，之前发出的预览仍固定在旧快照。
  const changed = structuredClone(content); changed.home.heroTitle = '第二份草稿';
  const second = await (await request.put(url, { headers, data: { content: changed, version: draft.version } })).json();
  await page.reload();
  await expect(page.getByRole('heading', { name: content.home.heroTitle })).toBeVisible();
  // 即使携带预览 Cookie，SEO 和公开搜索仍按正式 Host 读取。
  const sitemap = await page.context().request.get(`${WEB_BASE_URL}/sitemap.xml`);
  expect(await sitemap.text()).not.toContain('private-draft');
  const search = await page.context().request.get(`${WEB_BASE_URL}/api/search?q=${encodeURIComponent('不能进入公开搜索')}`);
  expect(JSON.stringify(await search.json())).not.toContain('未发布教程');
  const published = await (await request.post(url, { headers,
    data: { action: 'publish', version: second.version, revision_id: second.draftRevisionId } })).json();
  expect(published.hasDraft).toBe(false);
  expect((await (await request.get(url, { headers })).json()).home.heroTitle).toBe('第二份草稿');
  const restored = await (await request.post(url, { headers,
    data: { action: 'restore', version: published.version, revision_id: baseline.publishedRevisionId } })).json();
  expect(restored.hasDraft).toBe(true);
  expect((await (await request.get(url, { headers })).json()).home.heroTitle).toBe('第二份草稿');
  expect(restored.content.home.heroTitle).toBe(baseline.content.home.heroTitle);
  const exported = await (await request.get(`${ADMIN_BASE_URL}/api/sites/${site.id}/export?draft=1`, { headers })).json();
  expect(exported.content.home.heroTitle).toBe(baseline.content.home.heroTitle);
  const anon = await request.put(url, { data: { content, version: restored.version } });
  expect(anon.status()).toBe(401);
  // 后台界面入口可用。
  await pageWithAdminSession(page, request);
  await page.goto(`${ADMIN_BASE_URL}/content`);
  await expect(page.getByRole('button', { name: '版本历史' })).toBeVisible();
  await expect(page.getByRole('button', { name: '发布草稿' })).toBeVisible();
  await page.getByRole('combobox').first().selectOption(String(site.id));
  await expect(page.getByLabel('Hero 标题', { exact: true })).toHaveValue(baseline.content.home.heroTitle);
  await page.getByLabel('Hero 标题', { exact: true }).fill('通过后台界面发布');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByRole('button', { name: '草稿已保存 ✓' })).toBeVisible();
  await page.getByRole('button', { name: '发布草稿', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('通过后台界面发布');
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect((await (await request.get(url, { headers })).json()).home.heroTitle).toBe('通过后台界面发布');
  await page.getByRole('button', { name: '版本历史' }).click();
  await expect(page.getByRole('dialog')).toContainText('内容版本历史');
  await page.screenshot({ path: 'test-results/content-history.png', fullPage: true, animations: 'disabled' });
});
