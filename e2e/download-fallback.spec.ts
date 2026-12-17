import { test, expect } from '@playwright/test';
import {
  ADMIN_BASE_URL,
  WEB_BASE_URL,
  adminCookieHeader,
  ensureDemoAsset,
  getDemoSite,
} from './helpers';

test('网盘失效切换同项目渠道，有提取码时先回下载页，人工停用不再跳转', async ({
  request,
  page,
}) => {
  const cookie = await adminCookieHeader(request);
  const { projectId } = await getDemoSite(request, cookie);
  const root = ADMIN_BASE_URL + '/api/pan-distributions';
  const headers = { cookie };
  const ids: number[] = [];
  async function add(provider: string) {
    const res = await request.post(root, {
      headers,
      data: {
        project_id: projectId,
        provider,
        url: 'https://example.test/' + provider,
        sort_order: 0,
      },
    });
    expect(res.status()).toBe(201);
    const { id } = await res.json();
    ids.push(id);
    return id;
  }
  const patch = async (id: number, data: object) => {
    expect((await request.patch(root + '/' + id, { headers, data })).status()).toBe(200);
  };
  try {
    const primary = await add('OTHER');
    const backup = await add('QUARK');
    const old = WEB_BASE_URL + '/go/pan/' + primary + '?ref=guide';
    const redirect = () => request.get(old, { maxRedirects: 0 });
    await patch(primary, { status: 'INVALID' });
    const res = await redirect();
    expect(res.status()).toBe(302);
    // 未核对版本和健康状态时，即使没有提取码，也必须先回本站确认。
    const review = '/download?pan=' + backup + '&ref=guide#pan-downloads';
    expect(res.headers().location).toBe(review);
    await page.goto(WEB_BASE_URL + review);
    await expect(page.locator('#pan-downloads [role=status]')).toContainText('原网盘链接已失效');
    const external = await request.get(WEB_BASE_URL + '/go/pan/' + backup, { maxRedirects: 0 });
    expect(external.status()).toBe(302);
    expect(external.headers().location).toBe('https://example.test/QUARK');
    await patch(backup, { access_code: 'q123' });
    const confirm = (await redirect()).headers().location!;
    expect(confirm).toBe('/download?pan=' + backup + '&ref=guide#pan-downloads');
    // 相同的 hash 导航不会请求新的 SSR 页面，重新读取更新后的提取码。
    await page.reload();
    await expect(page.locator('#pan-downloads [role=status]')).toContainText('提取码 q123');
    await expect(page.locator('#pan-downloads a').filter({ hasText: 'q123' })).toHaveAttribute(
      'href',
      '/go/pan/' + backup + '?ref=guide',
    );
    await patch(primary, { status: 'DISABLED' });
    expect((await redirect()).status()).toBe(404);
  } finally {
    for (const id of ids) await request.delete(root + '/' + id, { headers });
  }
});

test('直链失败倒计时可取消，重试后自动切换保留来源且只兑换一次', async ({ page, request }) => {
  const cookie = await adminCookieHeader(request);
  const id = await ensureDemoAsset(request, cookie, await getDemoSite(request, cookie));
  const expires_at = new Date(Date.now() + 300_000).toISOString();
  let issued = 0;
  let attempt = 0;
  await page.route('**/api/redeem', (route) => {
    issued++;
    return route.fulfill({
      json: { ticket: 'test-ticket-1234567890', expires_at, max_requests: 16 },
    });
  });
  await page.route('**/api/download/status', (route) =>
    route.fulfill({
      json: {
        valid: true,
        state: 'failed',
        outcome: 'UPSTREAM_ERROR',
        expires_at,
        is_range: false,
        remaining_requests: 15,
        attempt_id: String(++attempt),
        attempt_updated_at: new Date().toISOString(),
        alternatives: [
          { channel: 'github', id, automatic: true, label: 'GitHub 官方下载', accessCode: null },
        ],
      },
    }),
  );
  await page.route('**/go/github/**', (route) => route.fulfill({ body: 'official' }));
  await page.goto(WEB_BASE_URL + '/download?tag=v1.0.0-e2e&platform=all&arch=all&ref=guide');
  await page.getByRole('button', { name: '高速直链下载' }).first().click();
  await page.getByRole('textbox').first().fill('demo-code');
  await page.getByRole('button', { name: '兑换', exact: true }).click();
  const file = page.getByRole('link', { name: '下载文件', exact: true });
  // 只拦截浏览器实际下载，仍由组件触发查询和重试。
  await file.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault()));
  await file.click();
  const cancel = page.getByRole('button', { name: '取消切换' });
  await cancel.click();
  await expect(page.getByText(/可选择备用渠道/)).toBeVisible();
  await page.getByRole('link', { name: '重试此链接' }).click();
  await expect(cancel).toBeVisible();
  await expect(page).toHaveURL(WEB_BASE_URL + '/go/github/' + id + '?ref=guide', {
    timeout: 12000,
  });
  expect(issued).toBe(1);
});
