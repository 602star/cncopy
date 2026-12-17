import { test, expect } from '@playwright/test';
import {
  ADMIN_BASE_URL,
  WEB_BASE_URL,
  adminCookieHeader,
  adminJson,
  ensureDemoAsset,
  getDemoSite,
} from './helpers';

/**
 * 用例 4:前台下载页渲染(Host 解析 → 站点壳 → 资产列表)。
 *
 * seed 已把 localhost / 127.0.0.1 作为 demo 租户 PRIMARY host,故直接访问即可。
 * 断言:页面标题为「下载」,资产(若已由备份/兑换用例准备)或空态可见——
 * 保证「页面能渲染、不 5xx」这一最小回归。
 */
test('前台下载页可访问并渲染站点内容', async ({ page }) => {
  const res = await page.goto(`${WEB_BASE_URL}/download`);
  expect(res?.status()).toBe(200);

  await expect(page.getByRole('heading', { name: '下载', exact: true })).toBeVisible();
  // 站点壳的品牌名(seed:演示项目中文站)应出现在页头。
  await expect(page.getByRole('banner').getByText('演示项目中文站').first()).toBeVisible();
});

test('分享筛选优先于设备检测，切换版本仅加载当前资产且保留归因', async ({ page, request }) => {
  const cookie = await adminCookieHeader(request);
  const demo = await getDemoSite(request, cookie);
  await ensureDemoAsset(request, cookie, demo);
  const tag = 'beta-' + Date.now();
  const created = await adminJson<{id:number}>(request, 'POST', '/api/releases', cookie, {
    project_id: demo.projectId,
    tag,
    prerelease: true,
    body: 'download-test-body-only',
  });
  expect(created.status).toBe(201);
  await page.goto(WEB_BASE_URL + '/download?tag=' + tag);
  await expect(page.getByText(/原链接的版本/)).toBeVisible();
  const upload = await request.post(ADMIN_BASE_URL + '/api/releases/' + created.body.id, {
    headers: { cookie, 'x-file-name': 'beta-linux-arm64.deb' },
    data: Buffer.from('test package'),
  });
  expect(upload.status()).toBe(201);
  const response = await page.goto(
    `${WEB_BASE_URL}/download?tag=${tag}&platform=linux&arch=arm64&ref=guide`,
  );
  const html = await response!.text();
  expect(html).not.toContain('cncopy-e2e-demo.exe');
  expect(html).not.toContain('download-test-body-only');
  await expect(page.getByRole('heading', { name: '当前版本 ' + tag })).toBeVisible();
  const linux = page.getByRole('button', { name: 'Linux', exact: true });
  const arm = page.getByRole('button', { name: 'ARM64', exact: true });
  await expect(linux).toHaveAttribute('aria-pressed', 'true');
  await expect(arm).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '全部', exact: true }).click();
  await page.getByRole('button', { name: '全部架构', exact: true }).click();
  await expect(page).toHaveURL(/arch=all/);
  await page.locator('#release-select').selectOption('v1.0.0-e2e');
  await expect(page.getByText('cncopy-e2e-demo.exe', { exact: true })).toBeVisible();
  const params = new URL(page.url()).searchParams;
  expect(params.get('tag')).toBe('v1.0.0-e2e');
  expect(params.get('ref')).toBe('guide');
  expect(params.get('platform')).toBe('all');
  await page.reload();
  await expect(page.locator('#release-select')).toHaveValue('v1.0.0-e2e');
  await expect(page.getByRole('button', { name: '全部', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
