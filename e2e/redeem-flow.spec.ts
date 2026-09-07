import { test, expect } from '@playwright/test';
import { WEB_BASE_URL, ADMIN_BASE_URL, adminCookieHeader, getDemoSite, ensureDemoAsset } from './helpers';

/**
 * 用例 6:兑换码全链路 —— admin 建批次拿明文码 → 前台下载页输入码 → 得到下载直链。
 *
 * 依赖:环境提供 REDEEM_CODE_PEPPER 与 TICKET_SIGNING_SECRET。
 */
test('兑换码:后台生成 → 前台兑换成功并展示直链', async ({ page, request }) => {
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
  // 下载网关（Go）不在此 E2E 环境内，故此处只校验直链 URL 形态（含非空 ticket 段），
  // 不实际请求网关；如需打通网关落盘，需在 scripts/e2e.sh 中额外拉起 gateway。
  const href = await downloadLink.getAttribute('href');
  expect(href).toBeTruthy();
  expect(href).toContain('/d/');
  const ticket = (href ?? '').split('/d/').pop() ?? '';
  expect(ticket.length).toBeGreaterThan(0);
  expect(ticket).not.toContain('/');
  expect(ticket).not.toMatch(/\s/);
});
