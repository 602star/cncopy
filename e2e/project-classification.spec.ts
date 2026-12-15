import { expect, test } from '@playwright/test';
import { ADMIN_BASE_URL, pageWithAdminSession } from './helpers';

test('批量整理项目后，站点和域名沿用项目分类', async ({ page, request }) => {
  const key = `class-${Date.now()}`;
  const group = `工具-${key}`;
  await pageWithAdminSession(page, request);
  const create = async (path: string, data: object) => {
    const res = await page.request.post(`${ADMIN_BASE_URL}/api/${path}`, { data });
    expect(res.status()).toBe(201);
    return (await res.json()).id as number;
  };
  let firstHost = 0;
  let secondSite = 0;
  for (const suffix of ['a', 'b']) {
    const name = `${key}-${suffix}`;
    const project_id = await create('projects', { key: name, name, tags: [suffix] });
    const site_id = await create('sites', { project_id, domain: `${name}.test` });
    const host = await create('hosts', {
      site_id,
      hostname: `dl.${name}.test`,
      host_type: 'DOWNLOAD',
    });
    if (suffix === 'a') firstHost = host;
    else secondSite = site_id;
  }
  await page.goto(`${ADMIN_BASE_URL}/projects`);
  const search = page.getByPlaceholder('搜索项目、分组或标签');
  const rows = page.locator('tbody tr');
  await search.fill(key);
  await expect(rows).toHaveCount(2);
  await page.getByRole('button', { name: '全选本页', exact: true }).click();
  await page.getByRole('button', { name: /批量整理/ }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('项目分组').fill(group);
  await modal.getByText('应用到所选项目').click();
  const groupFilter = page.getByLabel('按项目分组筛选');
  const tagFilter = page.getByLabel('按项目标签筛选');
  await groupFilter.selectOption({ label: group });
  await expect(rows).toHaveCount(2);
  await rows
    .filter({ hasText: key + '-a' })
    .getByRole('button', { name: '编辑' })
    .click();
  await modal.getByLabel('项目标签').fill('a，重点,重点');
  await modal.getByRole('button', { name: '保存' }).click();
  await expect(modal).toHaveCount(0);

  for (const path of ['projects', 'sites', 'hosts']) {
    await page.goto(`${ADMIN_BASE_URL}/${path}`);
    await groupFilter.selectOption({ label: group });
    await expect(rows).toHaveCount(2);
    await tagFilter.selectOption({ label: '重点' });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(key + '-a');
    await expect(rows).toContainText('#重点');
    await page.getByText('清空筛选', { exact: true }).click();
    await expect(groupFilter).toHaveValue('');
    await expect(tagFilter).toHaveValue('');
  }

  const moved = await page.request.patch(`${ADMIN_BASE_URL}/api/hosts/${firstHost}`, {
    data: { site_id: secondSite },
  });
  expect(moved.status()).toBe(200);
  await page.reload();
  await groupFilter.selectOption({ label: group });
  await tagFilter.selectOption({ label: 'b' });
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: `dl.${key}-a.test` })).not.toContainText('#重点');
});

test('分类目录支持空分组、改名、合并、删除，并同步筛选和站点域名', async ({ page, request }) => {
  const stamp = String(Date.now());
  const key = 'catalog-' + stamp;
  const group = '原组' + stamp;
  const renamed = '新组' + stamp;
  const target = '目标' + stamp;
  const tag = '标签' + stamp;
  await pageWithAdminSession(page, request);
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`${ADMIN_BASE_URL}/api/${path}`, { data });
    expect(res.status()).toBe(201);
    return (await res.json()).id;
  };
  const project_id = await post('projects', {
    key,
    name: key,
    group_name: group,
    tags: [tag, '保留'],
  });
  const site_id = await post('sites', { project_id, domain: key + '.test' });
  await post('hosts', { site_id, hostname: key + '.test', host_type: 'PRIMARY' });
  await post('hosts', { site_id, hostname: 'dl.' + key + '.test', host_type: 'DOWNLOAD' });

  await page.goto(ADMIN_BASE_URL + '/projects');
  const dialog = page.getByRole('dialog');
  const open = page.getByRole('button', { name: '管理分组和标签' });
  const filter = page.getByLabel('按项目分组筛选');
  const find = async (name: string) => {
    await dialog.getByPlaceholder(/搜索分组|搜索标签/).fill(name);
    return dialog.getByRole('row').filter({ hasText: name });
  };
  await filter.selectOption({ label: group });
  await open.click();
  await dialog.getByText('新建分组').click();
  await dialog.getByLabel('分组名称').fill(target);
  await dialog.getByText('确认新建').click();
  await expect(await find(target)).toContainText('未使用');
  await (await find(group)).getByText('重命名').click();
  await expect(dialog).toContainText('1 个项目 · 1 个站点 · 2 个域名');
  await dialog.getByLabel('新名称').fill(target);
  await expect(dialog.getByText('确认重命名')).toBeDisabled();
  await dialog.getByLabel('新名称').fill(renamed);
  await dialog.getByText('确认重命名').click();
  await expect(filter.locator('option:checked')).toHaveText(renamed);
  await (await find(renamed)).getByText('合并').click();
  await dialog.getByLabel('合并到已有分组').selectOption(target);
  await dialog.getByText('确认合并').click();
  await (await find(target)).getByText('1 个项目 · 1 个站点 · 2 个域名').click();
  await expect(filter.locator('option:checked')).toHaveText(target);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await open.click();
  await dialog.getByRole('button', { name: /标签（/ }).click();
  await (await find(tag)).getByText('删除').click();
  await expect(dialog).toContainText('保留其他标签');
  await dialog.getByText('确认删除').click();
  await expect(dialog.getByPlaceholder('搜索标签')).toBeVisible();
  await dialog.getByRole('button', { name: '关闭' }).click();
  for (const path of ['sites', 'hosts']) {
    await page.goto(ADMIN_BASE_URL + '/' + path);
    await filter.selectOption({ label: target });
    const rows = page.locator('tbody tr');
    await expect(rows).toHaveCount(path === 'sites' ? 1 : 2);
    await expect(rows.first()).toContainText('#保留');
    await expect(rows.first()).not.toContainText(tag);
  }
});

test('发布、同步、网盘和域名绑定使用项目分类查找，切换筛选清除同步勾选', async ({
  page,
  request,
}) => {
  const key = 'pick-' + Date.now();
  const group = '工具-' + key;
  const tag = '重点-' + key;
  await pageWithAdminSession(page, request);
  const create = async (path: string, data: object) => {
    const res = await page.request.post(ADMIN_BASE_URL + '/api/' + path, { data });
    expect(res.status()).toBe(201);
    return (await res.json()).id as number;
  };
  const project_id = await create('projects', {
    key,
    name: key,
    group_name: group,
    tags: [tag],
    github_owner: 'test',
    github_repo: key,
  });
  const site_id = await create('sites', { project_id, domain: key + '.test' });
  await create('releases', { project_id, tag: 'v1' });
  await create('pan-distributions', { project_id, provider: 'QUARK' });
  const rows = page.locator('tbody tr');
  for (const path of ['releases', 'sync', 'pan']) {
    await page.goto(ADMIN_BASE_URL + '/' + path);
    await page.getByLabel('按项目分组筛选').selectOption({ label: group });
    await page.getByLabel('按项目标签筛选').selectOption({ label: tag });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(key);
    if (path === 'sync') {
      await page.getByRole('button', { name: '全选本页', exact: true }).click();
      await expect(rows.getByRole('checkbox')).toBeChecked();
      await page.getByPlaceholder('搜索项目、仓库或标签').fill(key);
      await expect(rows.getByRole('checkbox')).not.toBeChecked();
      await rows.getByRole('checkbox').check();
      await page.getByLabel('按项目标签筛选').selectOption('');
      await expect(rows.getByRole('checkbox')).not.toBeChecked();
    }
  }

  for (const [path, action, kind, id] of [
    ['pan', '新增网盘', '项目', project_id],
    ['hosts', '添加域名', '站点', site_id],
  ] as const) {
    await page.goto(ADMIN_BASE_URL + '/' + path);
    await page.getByRole('button', { name: action, exact: true }).click();
    const parent = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('combobox', { name: kind, exact: true }) });
    const open = parent.getByRole('button', { name: '搜索' + kind, exact: true });
    await open.click();
    const picker = page.getByRole('dialog', { name: '查找' + kind });
    await picker.getByLabel('按项目分组筛选').selectOption({ label: group });
    await picker.getByLabel('按项目标签筛选').selectOption({ label: tag });
    const search = picker.getByRole('searchbox');
    await search.fill('no-match-' + key);
    await expect(picker.getByText('没有匹配的', { exact: false })).toBeVisible();
    await search.fill(kind === '站点' ? key + '.test' : key.toUpperCase());
    await search.press('Enter');
    const field = parent.getByRole('combobox', { name: kind, exact: true });
    await expect(field).toHaveValue(String(id));
    await open.click();
    await picker.getByRole('searchbox').press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(field).toHaveValue(String(id));
  }
});
