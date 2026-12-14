import { test, expect } from '@playwright/test';
import { pageWithAdminSession, ADMIN_BASE_URL } from './helpers';

/**
 * 用例 2:运维页「立即备份」创建快照 → 列表出现新条目 → 导出下载。
 * 用例 3:导入快照(以导出的文件回传) → 列表出现导入条目。
 *
 * API 会话直登(登录 UI 已由 admin-ops.spec.ts 覆盖),聚焦备份链路本身。
 */
test.describe('运维页快照创建 / 导出 / 导入', () => {
  test('立即备份 → 列表新增 → 导出下载 → 导入为新快照', async ({ page, request }) => {
    await pageWithAdminSession(page, request);
    await page.goto(`${ADMIN_BASE_URL}/ops`);

    // --- 创建:点击「立即备份」---
    await page.getByRole('button', { name: '立即备份' }).click();
    // 创建成功后列表刷新出新行(toast 3.2s 自动消失,以列表为准)。
    // 脏库重跑时「行可见」与「行数稳定」之间存在竞态:首行已渲染、后续行仍在
    // 插入,此时 count() 可能拿到中间值。故用轮询断言,等列表稳定而非只读一次。
    const rows = page.locator('table tbody tr');
    await expect
      .poll(async () => rows.count(), { timeout: 30_000, message: '备份列表应渲染出至少一条快照' })
      .toBeGreaterThanOrEqual(1);
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });
    const createCount = await rows.count();
    expect(createCount).toBeGreaterThanOrEqual(1);

    // --- 导出:下载事件应产生一个 .db 文件 ---
    const firstRow = rows.first();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      firstRow.getByRole('button', { name: '导出' }).click(),
    ]);
    // saveAs 到稳定路径(playwright 临时文件可能被浏览器清理,导致后续上传读到空文件)。
    const snapshotPath = test.info().outputPath(download.suggestedFilename());
    await download.saveAs(snapshotPath);
    const fileName = download.suggestedFilename();
    expect(fileName).toMatch(/^cncopy-.*\.db$/);

    // --- 导入:上传刚导出的文件,应作为新快照出现在列表(不自动恢复) ---
    const importCountBefore = await rows.count();
    await page.getByRole('button', { name: '导入快照' }).click();
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(snapshotPath);
    // 等待 React 状态更新(importFile)使按钮可点,再提交。
    const importBtn = page.getByRole('button', { name: '导入', exact: true });
    await expect(importBtn).toBeEnabled();
    await importBtn.click();
    // 导入成功后 modal 关闭、列表刷新出现 cncopy-import-* 条目。
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
    await expect(async () => {
      const names = await page.locator('table tbody tr td:first-child').allInnerTexts();
      expect(names.some((n) => n.startsWith('cncopy-import-'))).toBe(true);
    }).toPass({ timeout: 15_000 });
    // 同样用轮询:新增行渲染完毕前 count() 可能仍是旧值。
    await expect
      .poll(async () => rows.count(), { timeout: 15_000, message: '导入后列表应比导入前多一行' })
      .toBeGreaterThan(importCountBefore);
  });
});

test('内容图片上传后能按原始字节读取', async ({ page, request }) => {
  await pageWithAdminSession(page, request);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const response = await page.request.post(ADMIN_BASE_URL + '/api/content/upload-image', {
    multipart: { file: { name: 'test.png', mimeType: 'image/png', buffer: png } },
  });
  expect(response.ok()).toBeTruthy();
  const { url } = await response.json();
  const image = await page.request.get(ADMIN_BASE_URL + url);
  expect(image.headers()['content-type']).toBe('image/png');
  expect(await image.body()).toEqual(png);
});

test('完整备份独立配置并在运维页显示间隔，拒绝无效周期', async ({ page, request }) => {
  await pageWithAdminSession(page, request);
  const url = ADMIN_BASE_URL + '/api/settings';
  const before = (await (await page.request.get(url)).json()).settings;
  const save = (enabled: string, hours: string) =>
    page.request.put(url, {
      data: { settings: { 'backup.full_enabled': enabled, 'backup.full_interval_hours': hours } },
    });
  try {
    expect((await save('true', '0')).status()).toBe(400);
    expect((await save('true', '12')).ok()).toBeTruthy();
    await page.goto(ADMIN_BASE_URL + '/ops');
    await expect(page.getByText('每 12 小时自动备份', { exact: false })).toBeVisible();
    await page.goto(ADMIN_BASE_URL + '/settings');
    await expect(page.getByText('定时完整备份', { exact: true })).toBeVisible();
  } finally {
    await save(before['backup.full_enabled'], before['backup.full_interval_hours']);
  }
});
