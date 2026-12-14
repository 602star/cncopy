import { test, expect } from '@playwright/test';
import { ADMIN_BASE_URL, adminCookieHeader, adminJson, pageWithAdminSession } from './helpers';

/**
 * 用例:数据统计页 —— KPI/分布区块渲染 + 导出 CSV 真实落盘 + /api/stats 聚合结构。
 *
 * 覆盖此前缺失的统计回归面:页面骨架(六个下载 KPI + 广告指标 + 各分布区块)、
 * CSV 导出的文件名与内容(含 BOM,便于 Excel 正确识别 UTF-8),以及聚合接口的稳定 shape。
 *
 * 说明:此处只断言结构与字段完整性,不断言具体数值——数值随套件内其他用例
 * (下载/兑换/广告)累积变化,断言绝对值会让用例互相耦合。
 */

test.describe('数据统计', () => {
  test('统计页区块渲染 + 导出 CSV + 聚合接口结构', async ({ page, request }) => {
    await pageWithAdminSession(page, request);
    await page.goto(`${ADMIN_BASE_URL}/stats`);

    // --- 页面骨架 ---
    await expect(page.getByRole('heading', { name: '数据统计' })).toBeVisible({ timeout: 15_000 });
    for (const label of ['下载请求', '独立来源 IP', '请求成功', '发送字节', '缓存节省', '回源字节']) {
      await expect(page.locator('p').filter({ hasText: new RegExp(`^${label}$`) })).toBeVisible();
    }
    // 长尾/分布区块(GeoIP 未配置时仍有标题与空态)。
    for (const section of ['站点运营排行', '每日下载请求趋势', '下载结果分布', '下载健康指标', '外部渠道跳转', '广告指标', '教程转化漏斗', '教程转化排行', '直链失败原因排行']) {
      await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
    }
    // 广告指标四项:曝光 / 点击 / 可见 / 渲染。
    for (const metric of ['曝光', '点击', '可见', '渲染']) {
      await expect(page.getByText(metric, { exact: true })).toBeVisible();
    }

    const ranking = page.getByRole('combobox', { name: '排序指标' });
    await ranking.selectOption('redirects');
    await expect(page.locator('th[aria-sort=descending]').filter({hasText:'外部跳转'})).toBeVisible();
    const domain = page.getByRole('button', { name: 'demo.example.cn', exact: true });
    await domain.click();
    await expect(page.locator('table').filter({has: domain}).locator('tbody tr')).toHaveCount(1);
    await expect(ranking).toHaveValue('redirects');

    // --- 导出 CSV:文件名 stats-YYYY-MM-DD.csv,内容为 UTF-8 BOM + 指标行 ---
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByRole('button', { name: '导出 CSV' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^stats-\d{4}-\d{2}-\d{2}\.csv$/);

    const csvPath = await download.path();
    expect(csvPath).toBeTruthy();
    const csv = (await import('node:fs')).readFileSync(csvPath as string, 'utf-8');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    for (const row of ['站点运营排行,站点编号,域名', 'demo.example.cn', '统计范围,', '指标,值', '下载请求总数,', '广告曝光,', '广告点击,', '下载结果,请求数']) {
      expect(csv, `CSV 应包含「${row}」`).toContain(row);
    }

    // --- 聚合接口:字段结构稳定(前端图表依赖这些键) ---
    const cookie = await adminCookieHeader(request);
    const stats = await adminJson<{
      downloads: Record<string, number>;
      ads: Record<string, number>;
      outcomes: unknown[];
      trend: unknown[];
    }>(request, 'GET', '/api/stats?range=all', cookie);
    expect(stats.status).toBe(200);
    for (const key of ['total', 'completed', 'bytesSent', 'originBytes', 'cacheHitBytes', 'uniqueVisitors']) {
      expect(typeof stats.body.downloads[key], `downloads.${key} 应为数值`).toBe('number');
    }
    for (const key of ['total', 'views', 'clicks', 'viewable', 'rendered']) {
      expect(typeof stats.body.ads[key], `ads.${key} 应为数值`).toBe('number');
    }
    expect(Array.isArray(stats.body.outcomes)).toBe(true);
    expect(Array.isArray(stats.body.trend)).toBe(true);
  });
});
