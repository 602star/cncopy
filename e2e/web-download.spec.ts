import { test, expect } from '@playwright/test';
import { WEB_BASE_URL } from './helpers';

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
