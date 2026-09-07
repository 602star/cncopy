import { test, expect } from '@playwright/test';
import { WEB_BASE_URL } from './helpers';

/**
 * 用例：前台下载页响应式 + 暗色模式回归。
 *
 * 覆盖「体验打磨」相关的两类回归面：
 * - 移动端(375×812)与桌面端均无横向溢出（首屏横向滚动是移动端体验的常见回归点）；
 * - 暗色模式（prefers-color-scheme: dark）下 data-theme 正确置为 dark，页面正常渲染。
 */

test.describe('前台下载页响应式与暗色', () => {
  test('移动端(375×812) + 暗色：无横向溢出、下载标题可见、data-theme=dark', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'dark' });

    const res = await page.goto(`${WEB_BASE_URL}/download`);
    expect(res?.status()).toBe(200);

    await expect(page.getByRole('heading', { name: '下载', exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('桌面 + 暗色：无横向溢出、站点品牌可见、data-theme=dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });

    const res = await page.goto(`${WEB_BASE_URL}/download`);
    expect(res?.status()).toBe(200);

    await expect(page.getByRole('banner').getByText('演示项目中文站').first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
