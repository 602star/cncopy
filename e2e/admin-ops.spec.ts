import { test, expect } from '@playwright/test';
import { ADMIN_BASE_URL, adminPassword } from './helpers';

/**
 * 用例 1:admin 登录 → 进入运维页,快照列表首次进入即加载(回归:曾需手动刷新)。
 *
 * 覆盖:「登录 → 运维页快照加载」。
 */
test('admin 登录后,运维页快照列表首次进入即显示', async ({ page }) => {
  // 1. 未登录访问后台页面 → 重定向到 /login。
  await page.goto(`${ADMIN_BASE_URL}/ops`);
  await expect(page).toHaveURL(/\/login/);

  // 2. 登录表单提交 → 跳回后台首页。
  await page.goto(`${ADMIN_BASE_URL}/login`);
  await page.getByLabel('账号').fill('admin');
  await page.getByLabel('管理密码').fill(adminPassword());
  await page.getByRole('button', { name: '登录' }).click();
  await expect(page).toHaveURL(new RegExp(`^${ADMIN_BASE_URL}/?$`));

  // 3. 进入运维页:无需手动刷新,快照列表区(含「快照列表」标题)直接出现。
  await page.goto(`${ADMIN_BASE_URL}/ops`);
  await expect(page.getByRole('heading', { name: '运维' })).toBeVisible();
  await expect(page.getByText('快照列表', { exact: false })).toBeVisible();
  // 骨架屏(loading)不应常驻:加载完成后表格或空态文案出现。
  await expect(
    page.getByText('暂无快照', { exact: false }).or(page.locator('table')),
  ).toBeVisible({ timeout: 15_000 });
});
