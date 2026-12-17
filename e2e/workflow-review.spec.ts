import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  ADMIN_BASE_URL as admin,
  WEB_BASE_URL as web,
  adminCookieHeader,
  getDemoSite,
  pageWithAdminSession,
} from './helpers';

test('后台拒绝矛盾范围，同名文件复用、替换确认和并发覆盖保护', async ({ request }) => {
  const cookie = await adminCookieHeader(request);
  const { projectId, siteId } = await getDemoSite(request, cookie);
  const headers = { cookie };
  const base = admin + '/api/releases';
  const bad = await request.post(admin + '/api/redeem-batches', {
    headers,
    data: {
      name: 'scope-mismatch',
      quantity: 1,
      site_id: siteId,
      scope_type: 'site',
      scope_id: siteId + 1,
    },
  });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error).toBe('invalid_scope');
  const { id } = await (
    await request.post(base, {
      headers,
      data: { project_id: projectId, tag: 'race-' + Date.now(), review: true },
    })
  ).json();
  const url = base + '/' + id;
  const upload = (value: string, expected?: string) =>
    request.post(url, {
      headers: {
        cookie,
        'x-file-name': 'same.exe',
        ...(expected ? { 'x-replace-asset': expected } : {}),
      },
      data: Buffer.from(value),
    });
  const first = await Promise.all([upload('one'), upload('one')]);
  expect(first.map((r) => r.status()).sort()).toEqual([200, 201]);
  const conflict = await upload('two');
  expect(conflict.status()).toBe(409);
  const token = (await conflict.json()).details.expected;
  expect(token).toBeTruthy();
  const concurrent = await Promise.all([upload('two', token), upload('three', token)]);
  expect(concurrent.map((r) => r.status()).sort()).toEqual([200, 409]);
  const detail = await (await request.get(url, { headers })).json();
  expect(detail.assets).toHaveLength(1);
  expect(detail.assets[0].id).toBe((await first[0]!.json()).id);
  expect(detail.release.status).toBe('DRAFT');
});

test('多包待审到正式发布，补包后发码、下载、统计、反馈和旧链接回退', async ({
  browser,
  page,
  request,
}) => {
  const cookie = await adminCookieHeader(request);
  const { projectId, siteId } = await getDemoSite(request, cookie);
  await pageWithAdminSession(page, request);
  const user = await browser.newPage({ viewport: { width: 375, height: 812 }, locale: 'zh-CN' });
  const tag = 'publish-' + Date.now();
  const win = 'demo-windows-x64.exe';
  const mac = 'demo-macos-arm64.dmg';
  const file = (name: string, body: string) => ({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(body),
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  await page.goto(admin + '/releases?project_id=' + projectId);
  await expect(page.getByRole('combobox', { name: '项目', exact: true }).first()).toHaveValue(
    String(projectId),
  );
  await button('新建版本').click();
  await expect(dialog.getByRole('combobox', { name: '项目', exact: true })).toHaveValue(
    String(projectId),
  );
  await dialog.getByPlaceholder('例如 v1.0.0').fill(tag);
  await expect(dialog.getByLabel(/先保存为待审/)).toBeChecked();
  const created = page.waitForResponse(
    (r) => r.url() === admin + '/api/releases' && r.request().method() === 'POST',
  );
  await button('创建').click();
  const { id } = await (await created).json();
  const archive = () =>
    request.patch(admin + '/api/releases/' + id, {
      headers: { cookie },
      data: { status: 'ARCHIVED' },
    });
  try {
    const input = dialog.locator('input[type=file]');
    await input.setInputFiles([file(win, 'original'), file(mac, 'mac-test')]);
    await expect(dialog.getByText(/已有 2 个文件/)).toBeVisible();
    const download = web + '/download?tag=' + tag + '&platform=windows&arch=x64&ref=guide';
    await user.goto(download);
    await expect(user.getByText(/原链接的版本/)).toBeVisible();
    await expect(user.getByText(win, { exact: true })).toHaveCount(0);
    page.once('dialog', (d) => void d.dismiss());
    await input.setInputFiles(file(win, 'revision'));
    await expect(dialog.getByText(/已跳过/)).toBeVisible();
    // 结果先于详情刷新显示。等真实按钮恢复，再通过隐藏输入框模拟第二次选包。
    await expect(button('上传文件')).toBeEnabled();
    page.once('dialog', (d) => void d.accept());
    await input.setInputFiles(file(win, 'revision'));
    await expect(dialog.getByText(/已替换/)).toBeVisible();
    await expect(dialog.locator('tbody tr')).toHaveCount(2);
    await button('审核通过并发布').click();
    await expect(dialog.getByText(/已公开，新增/)).toBeVisible();
    await page.goto(admin + '/redeem');
    await button('新建批次').click();
    await page.getByRole('combobox', { name: '站点', exact: true }).selectOption(String(siteId));
    await expect(page.getByText('站点范围（可选）')).toHaveCount(0);
    await page.getByPlaceholder('2024 推广').fill(tag);
    await page.getByLabel(/码数量/).fill('1');
    await page.getByLabel('每码可用次数').fill('3');
    await button('生成兑换码').click();
    const code = await page.locator('main code').first().innerText();
    await user.goto(download);
    const card = user.locator('li[id^=file-]').filter({ hasText: win });
    await expect(card).toHaveCount(1);
    await expect(card).toBeInViewport();
    await card.getByRole('button', { name: '高速直链下载' }).click();
    await expect(card.getByText(/GitHub 官方下载/)).toHaveCount(0);
    await expect
      .poll(() => user.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await card.getByPlaceholder('输入兑换码').fill(code);
    await card.getByRole('button', { name: '查余量' }).click();
    await expect(card).toContainText('适用于此文件');
    await card.getByRole('button', { name: '兑换', exact: true }).click();
    const [saved] = await Promise.all([
      user.waitForEvent('download'),
      card.getByRole('link', { name: '下载文件' }).click(),
    ]);
    expect((await readFile(await saved.path())).toString()).toBe('revision');
    await expect(card.getByRole('link', { name: /查看安装指南/ })).toBeVisible();
    await user.reload();
    await expect(card).toContainText('剩余 15 次请求');
    await user.getByRole('button', { name: '反馈下载异常' }).click();
    await user.getByLabel('异常文件').selectOption({ label: win });
    await user.getByRole('button', { name: '提交反馈' }).click();
    await expect(user.getByText(/已收到反馈/)).toBeVisible();
    await page.reload();
    await page.getByPlaceholder('搜索批次名称 / 渠道').fill(tag);
    const row = page.getByRole('row').filter({ hasText: tag });
    await expect(row).toContainText('1/1 张');
    await expect(row).toContainText('1/3 次');
    await page.goto(admin + '/operations');
    const feedback = page.getByText(new RegExp(tag + '.*' + win));
    await expect(feedback).toBeVisible();
    const report = feedback.locator('../../..');
    await report.getByRole('link', { name: '定位排查 →' }).click();
    await expect(dialog).toContainText(win);
    await page.goBack();
    await report.getByLabel('处理备注').fill('已核对测试版本');
    await report.getByRole('button', { name: '标记已处理' }).click();
    await expect(report.getByText('已处理', { exact: true })).toBeVisible();
    expect((await archive()).ok()).toBeTruthy();
    await user.reload();
    await expect(user.getByText(/原链接的版本/)).toBeVisible();
    await expect(user.locator('li[id^=file-]')).toHaveCount(0);
    const alt = user.getByRole('link', { name: /查看稳定版/ });
    if (await alt.count()) {
      await alt.click();
      await expect(user).toHaveURL(/platform=windows&arch=x64&ref=guide/);
    }
  } finally {
    await archive();
    await user.close();
  }
});

test('用户从首页搜索跨版本找包，筛选落空后可回到最近稳定版，保留来源', async ({
  page,
  request,
}) => {
  const cookie = await adminCookieHeader(request);
  const { projectId } = await getDemoSite(request, cookie);
  const headers = { cookie };
  const list: number[] = [];
  const stamp = Date.now();
  const base = admin + '/api/releases';
  async function publish(suffix: string, name: string) {
    const tag = 'platform-' + stamp + '-' + suffix;
    const created = await request.post(base, { headers, data: { project_id: projectId, tag } });
    expect(created.status()).toBe(201);
    const { id } = await created.json();
    list.push(id);
    const asset = await request.post(base + '/' + id, {
      headers: { cookie, 'x-file-name': name },
      data: Buffer.from('local example'),
    });
    expect(asset.status()).toBe(201);
    return { tag, id, asset: (await asset.json()).id };
  }
  try {
    const file = 'macos-arm64-' + stamp + '.dmg';
    const mac = await publish('mac', file);
    const win = await publish('windows', 'windows-x64-' + stamp + '.exe');
    await page.goto(web);
    await page.getByRole('searchbox').first().fill(String(stamp));
    await page.getByRole('button', { name: /搜索总览/ }).click();
    await page.getByRole('link').filter({ hasText: file }).click();
    await expect(page.locator('#file-' + mac.asset)).toBeVisible();
    await page.goto(
      web + '/download?tag=' + win.tag + '&platform=macos&arch=arm64&ref=guide#file-' + win.asset,
    );
    await expect(page.getByText(/没有符合筛选条件/)).toBeVisible();
    await page.getByRole('button', { name: /查看 macOS 匹配版本/ }).click();
    await expect(page.locator('#release-select')).toHaveValue(mac.tag);
    await expect(page.getByText(file, { exact: true })).toBeVisible();
    const url = new URL(page.url());
    expect(url.hash).toBe('');
    expect(url.searchParams.get('ref')).toBe('guide');
    expect(url.searchParams.get('arch')).toBe('arm64');
    await page.getByRole('button', { name: '高速直链下载' }).click();
    await page.getByPlaceholder('输入兑换码').fill('PRIVATE-CODE');
    await page.getByRole('button', { name: '没有兑换码？向站点求助' }).click();
    const sent = page.waitForRequest((req) => req.url().endsWith('/api/download-feedback'));
    await page.getByRole('button', { name: '提交求助' }).click();
    const body = (await sent).postDataJSON();
    expect(body).toMatchObject({ reason: '咨询兑换码获取方式', tag: mac.tag, asset: mac.asset });
    expect(JSON.stringify(body)).not.toContain('PRIVATE-CODE');
    await expect(page.getByText(/已通知站点/)).toBeVisible();
    await expect(page.getByPlaceholder('输入兑换码')).toHaveValue('PRIVATE-CODE');
    await expect(page.locator('main').getByText(/GitHub 官方下载/)).toHaveCount(0);
  } finally {
    for (const id of list)
      await request.patch(base + '/' + id, { headers, data: { status: 'ARCHIVED' } });
  }
});

test('从草稿待办直达指定版本，上传完成后复查并移除待办', async ({ page, request }) => {
  const cookie = await adminCookieHeader(request);
  const { projectId } = await getDemoSite(request, cookie);
  const tag = 'pending-' + Date.now();
  const headers = { cookie };
  const created = await request.post(admin + '/api/releases', {
    headers,
    data: { project_id: projectId, tag },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  try {
    await pageWithAdminSession(page, request);
    await page.goto(admin + '/fleet?kind=files');
    const link = page
      .getByText(tag + ' 缺包或缺少可用渠道')
      .locator('../..')
      .getByRole('link', { name: '去补包 →' });
    await expect(link).toHaveAttribute(
      'href',
      '/releases?project_id=' + projectId + '&release=' + id,
    );
    await link.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(tag);
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'pending-windows-x64.exe',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('pending-test'),
    });
    await expect(dialog).toContainText('已公开，新增');
    const result = await request.get(admin + '/api/fleet?kind=files', { headers });
    expect(result.ok()).toBeTruthy();
    expect((await result.json()).list).not.toContainEqual(
      expect.objectContaining({ release_id: id }),
    );
    await page.goto(admin + '/fleet?kind=files');
    await expect(page.getByRole('button', { name: /待补包草稿/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(link).toHaveCount(0);
  } finally {
    await request.patch(admin + '/api/releases/' + id, { headers, data: { status: 'ARCHIVED' } });
  }
});
