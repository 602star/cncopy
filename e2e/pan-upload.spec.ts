import { expect, test } from '@playwright/test';
import { ADMIN_BASE_URL, pageWithAdminSession } from './helpers';

test('待上传网盘支持核对文件、粘贴分享、查重和替换链接', async ({ page, request }) => {
  await pageWithAdminSession(page, request);
  const name = 'pan-' + Date.now();
  async function create(path: string, data: object) {
    const res = await page.request.post(ADMIN_BASE_URL + '/api/' + path, { data });
    expect(res.status()).toBe(201);
    return (await res.json()).id as number;
  }
  const project_id = await create('projects', {
    name,
    key: name,
    github_owner: 'test',
    github_repo: name,
  });
  const id = await create('pan-distributions', { project_id, provider: 'QUARK' });
  const release = await create('releases', { project_id, tag: 'v1.0' });
  const upload = await page.request.post(ADMIN_BASE_URL + '/api/releases/' + release, {
    headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'test-x64.zip' },
    data: Buffer.from('test'),
  });
  expect(upload.status()).toBe(201);
  await page.goto(ADMIN_BASE_URL + '/');
  await page.getByRole('link', { name: /网盘待上传/ }).click();
  await expect(page.getByRole('tab', { name: /待上传/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByPlaceholder('搜索项目 / 网盘').fill(name);
  await page.setViewportSize({ width: 390, height: 844 });
  const fillShare = page.getByRole('button', { name: '填链接' });
  await expect(fillShare).toBeInViewport();
  await fillShare.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/上传参考 · v1.0/)).toBeVisible();
  await expect(dialog.getByLabel('优先级')).not.toBeVisible();
  await dialog.getByText('按渠道核对文件差异（1）').click();
  await expect(dialog.getByText(/QUARK .*新增 test-x64\.zip/)).toBeVisible();
  await expect(dialog.getByText('test-x64.zip', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/GitHub 下载/)).toHaveCount(0);
  const input = dialog.getByLabel('网盘分享链接');
  const url = 'https://pan.baidu.com/s/example?src=test#file';
  await input.fill(url + '\nhttps://pan.quark.cn/s/second');
  await expect(dialog.getByText(/检测到多个链接/)).toBeVisible();
  await input.evaluate(
    (element, value) => {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    },
    '分享文件\n链接：' + url + '\n提取码：Az73',
  );
  await expect(input).toHaveValue(url);
  await expect(dialog.getByLabel('网盘类型')).toHaveValue('BAIDU');
  await expect(dialog.getByLabel('提取码')).toHaveValue('Az73');
  await expect(dialog.getByLabel('发布状态')).toHaveValue('READY');
  await expect(dialog.getByRole('link', { name: /打开分享核对/ })).toHaveAttribute('href', url);
  await dialog.getByRole('button', { name: '保存并标记就绪' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('tab', { name: /已就绪/ }).click();
  await expect(page.locator('tbody')).toContainText('Az73');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: '新增网盘' }).click();
  await dialog.getByLabel('项目', { exact: true }).selectOption(String(project_id));
  await input.fill(url);
  await expect(dialog.getByText(/此项目已有百度网盘/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled();
  await page.goto(ADMIN_BASE_URL + '/pan?pan=' + id);
  await dialog.getByLabel('发布状态').selectOption('DISABLED');
  await input.fill('https://pan.quark.cn/s/replacement');
  await expect(dialog.getByLabel('提取码')).toHaveValue('');
  await expect(dialog.getByLabel('发布状态')).toHaveValue('DISABLED');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByPlaceholder('搜索项目 / 网盘').fill(name);
  await expect(page.locator('tbody')).toContainText('已禁用');
  await expect(page.locator('tbody')).not.toContainText('Az73');
});

test('批量登记、连续处理、行内回车、单条检测和新版本提醒', async ({ page, request }) => {
  await pageWithAdminSession(page, request);
  const name = 'multi-' + Date.now();
  async function create(path: string, data: object) {
    const res = await page.request.post(ADMIN_BASE_URL + '/api/' + path, { data });
    expect(res.status()).toBe(201);
    return (await res.json()).id as number;
  }
  const project_id = await create('projects', {
    name,
    key: name,
    github_owner: 'test',
    github_repo: name,
  });
  async function publish(tag: string) {
    const release = await create('releases', { project_id, tag });
    const upload = await page.request.post(ADMIN_BASE_URL + '/api/releases/' + release, {
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'test-x64.zip' },
      data: Buffer.from(tag),
    });
    expect(upload.status()).toBe(201);
  }
  await publish('v1');
  await page.goto(ADMIN_BASE_URL + '/pan');
  const dialog = page.getByRole('dialog');
  const query = page.getByPlaceholder('搜索项目 / 网盘');
  const rows = page.locator('tbody tr');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tab = (name: RegExp) => page.getByRole('tab', { name });
  await button('批量分发').click();
  await dialog.getByLabel('项目', { exact: true }).selectOption(String(project_id));
  await dialog
    .getByLabel('批量粘贴分享文案')
    .fill(
      '百度网盘：https://pan.baidu.com/s/demo\n提取码：Zd29\nhttps://pan.quark.cn/s/test?pwd=Ww23',
    );
  await button('识别并填入').click();
  await expect(dialog.getByLabel('百度网盘提取码')).toHaveValue('Zd29');
  await expect(dialog.getByLabel('夸克网盘提取码')).toHaveValue('Ww23');
  for (const p of ['UC网盘', '迅雷网盘', '阿里云盘']) await button(p).click();
  await dialog.getByLabel(/确认所填分享/).check();
  await button('保存 5 个渠道').click();
  await expect(dialog).toHaveCount(0);
  await query.fill(name);
  await expect(rows).toHaveCount(5);
  await tab(/待上传/).click();
  await expect(rows).toHaveCount(3);
  await rows.filter({ hasText: 'UC网盘' }).getByText('填链接').click();
  await dialog.getByLabel('网盘分享链接').fill('https://drive.uc.cn/s/demo');
  await button('保存并下一条').click();
  await expect(dialog.getByLabel('网盘类型')).toHaveValue('XUNLEI');
  await expect(dialog.getByLabel('网盘分享链接')).toHaveValue('');
  await dialog.getByLabel('网盘分享链接').fill('https://pan.xunlei.com/s/demo');
  await dialog.getByLabel('网盘分享链接').press('Control+Enter');
  await expect(dialog.getByLabel('网盘类型')).toHaveValue('ALIYUN');
  await button('取消').click();
  await expect(rows).toHaveCount(1);
  const quick = page.getByLabel(/快速填写/);
  await quick.fill('分享链接：https://example.test/ali\n提取码：a832');
  await quick.press('Enter');
  await expect(rows).toHaveCount(0);
  await tab(/已就绪/).click();
  await expect(rows).toHaveCount(5);
  await page.getByLabel('按网盘类型筛选').selectOption('ALIYUN');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('a832');
  await rows.getByRole('button', { name: /重新检测/ }).click();
  await expect(rows).toContainText('需人工核对');
  await tab(/异常/).click();
  await expect(rows).toHaveCount(1);
  await rows.getByRole('button', { name: /添加其他网盘/ }).click();
  await expect(dialog.getByLabel('项目', { exact: true })).toHaveValue(String(project_id));
  await expect(dialog.locator('option[value=BAIDU]')).toHaveCount(0);
  await button('取消').click();
  await page.getByLabel('按网盘类型筛选').selectOption('');
  await button('按项目分组').click();
  await expect(page.getByText('已配置 5 / 9')).toBeVisible();
  await publish('v2');
  await page.goto(ADMIN_BASE_URL + '/');
  await page.getByRole('link', { name: /网盘版本待更新/ }).click();
  await query.fill(name);
  await expect(rows).toHaveCount(5);
  await rows.filter({ hasText: '百度网盘' }).getByText('待更新 · v2').click();
  await dialog.getByLabel(/确认网盘已包含 v2/).check();
  await button('保存').click();
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: '百度网盘' })).toHaveCount(0);
  await tab(/全部/).click();
  await expect(rows.filter({ hasText: '百度网盘' })).toContainText('已确认 v2');
  await button('批量分发').click();
  await dialog.getByLabel('项目', { exact: true }).selectOption(String(project_id));
  await button('沿用待更新链接（4）').click();
  await expect(dialog.getByLabel('夸克网盘提取码')).toHaveValue('Ww23');
  await expect(dialog.getByLabel('阿里云盘提取码')).toHaveValue('a832');
  await expect(dialog.getByLabel('百度网盘分享链接')).toHaveCount(0);
  await expect(dialog.getByLabel(/确认所填分享/)).not.toBeChecked();
  await expect(button('保存 4 个渠道')).toBeDisabled();
  await dialog.getByLabel(/确认所填分享/).check();
  await button('保存 4 个渠道').click();
  await expect(dialog).toHaveCount(0);
  await expect(rows.filter({ hasText: '已确认 v2' })).toHaveCount(5);
  await tab(/版本待更新/).click();
  await expect(rows).toHaveCount(0);
  await tab(/异常/).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('a832');
  await rows.getByRole('button', { name: '编辑', exact: true }).click();
  await dialog.getByLabel('保存后检测链接').check();
  const checked = page.waitForResponse(
    (res) =>
      res.url().endsWith('/api/pan-distributions/check') && res.request().method() === 'POST',
  );
  await button('保存').click();
  expect((await checked).ok()).toBe(true);
});
