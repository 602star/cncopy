import { test, expect } from '@playwright/test';
import { WEB_BASE_URL, ADMIN_BASE_URL, GATEWAY_BASE_URL, DEMO_ASSET_PAYLOAD, adminCookieHeader, getDemoSite, ensureDemoAsset } from './helpers';

/**
 * 用例 6:兑换码全链路 —— admin 建批次拿明文码 → 前台下载页输入码 → 得到下载直链
 * → 真实请求网关下载，验证文件字节落盘（打通 ticket → gateway 的端到端闭环）。
 *
 * 依赖:环境提供 REDEEM_CODE_PEPPER、TICKET_SIGNING_SECRET，且已拉起下载网关
 * （scripts/e2e.sh 会编译并启动 gateway，配置 GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS=true）。
 */
test('兑换码:后台生成 → 前台兑换 → 直链真实下载到文件', async ({ page, request }) => {
  // --- 数据准备(admin API,显式携带会话 cookie) ---
  const cookie = await adminCookieHeader(request);
  const info = await getDemoSite(request, cookie);
  const assetId = await ensureDemoAsset(request, cookie, info);
  expect(assetId).toBeGreaterThan(0);

  const batchRes = await request.post(`${ADMIN_BASE_URL}/api/redeem-batches`, {
    headers: { cookie },
    data: {
      name: 'e2e-redeem',
      quantity: 1,
      site_id: info.siteId,
      max_uses: 1,
      scope_type: 'site',
    },
  });
  if (batchRes.status() !== 201) {
    throw new Error(`create redeem batch failed: HTTP ${batchRes.status()} ${await batchRes.text()}`);
  }
  const batch = (await batchRes.json()) as { batch_id: number; codes: string[] };
  const code = batch.codes[0];
  if (!code) throw new Error('no code returned');

  // --- 前台兑换(web UI) ---
  await page.goto(`${WEB_BASE_URL}/download`);
  const assetCard = page.locator('li', { hasText: 'cncopy-e2e-demo.exe' }).first();
  await expect(assetCard).toBeVisible({ timeout: 15_000 });

  await assetCard.getByRole('button', { name: '高速直链下载' }).click();
  await assetCard.getByPlaceholder('输入兑换码').fill(code);
  await assetCard.getByRole('button', { name: '兑换', exact: true }).click();

  await expect(assetCard.getByText('兑换成功')).toBeVisible({ timeout: 15_000 });
  const downloadLink = assetCard.getByRole('link', { name: '下载文件' });
  await expect(downloadLink).toBeVisible();

  // 「兑换码 → ticket → 网关直链」尾段：断言直链已按 /d/<ticket> 正确拼出。
  const href = await downloadLink.getAttribute('href');
  expect(href).toBeTruthy();
  expect(href).toContain('/d/');
  const ticket = (href ?? '').split('/d/').pop() ?? '';
  expect(ticket.length).toBeGreaterThan(0);
  expect(ticket).not.toContain('/');
  expect(ticket).not.toMatch(/\s/);

  // 端到端闭环：真实请求下载网关，验证 ticket 校验 + local:// 资产落盘。
  // 直链指向本地 gateway（resolveDownloadOrigin 在本地 Host 下落到 127.0.0.1:8080）。
  const downloadRes = await request.get(href!);
  expect(downloadRes.status(), `gateway download failed: ${await downloadRes.text()}`).toBe(200);
  const body = await downloadRes.body();
  // 字节级一致：下载内容必须等于上传时的演示 payload。
  expect(body.toString('utf-8')).toBe(DEMO_ASSET_PAYLOAD);
});
