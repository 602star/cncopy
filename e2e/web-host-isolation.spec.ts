import { test, expect } from '@playwright/test';
import { WEB_BASE_URL } from './helpers';

/**
 * 用例 5(负路径):未知 Host 不 fallback 到任何站点。
 * 这是多租户隔离的核心安全回归(§0.3)。
 *
 * - API 路由返回 404;
 * - 页面路由渲染 not-found(Next.js 16 的 notFound() 在 streaming 响应下
 *   状态码可能仍为 200,故同时断言「不出现 demo 站品牌」)。
 */
test('未知 Host 访问前台不 fallback 到 demo 站', async ({ request }) => {
  // API:明确 404。
  const apiRes = await request.get(`${WEB_BASE_URL}/api/site`, {
    headers: { host: 'unknown-e2e.example.com' },
  });
  expect(apiRes.status()).toBe(404);

  // 页面:不渲染 demo 站内容(品牌名不出现)。
  const pageRes = await request.get(`${WEB_BASE_URL}/download`, {
    headers: { host: 'unknown-e2e.example.com' },
  });
  const body = await pageRes.text();
  expect(body).not.toContain('演示项目中文站');
});
