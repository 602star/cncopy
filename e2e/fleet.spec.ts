import { expect, test } from '@playwright/test';
import { ADMIN_BASE_URL, pageWithAdminSession } from './helpers';

test('接入冲突可修正，已成功的项目不会重复执行，待办可认领', async ({ page, request }) => {
  await pageWithAdminSession(page, request);
  const group = 'fleet-' + Date.now();
  const inputs = [1, 2].map((i) => ({
    key: group + i,
    name: group + i,
    repo: 'test/' + group + i,
    domain: group + '.test',
    group,
    authorization: '测试项目',
  }));
  await page.goto(ADMIN_BASE_URL + '/fleet');
  const field = page.getByLabel('项目接入清单');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await field.fill(JSON.stringify(inputs));
  await button('预览新批次').click();
  await expect(page.getByText(/已处理 0 .*冲突或失败 1/)).toBeVisible();
  await button('确认执行 1 行').click();
  await expect(page.getByText(/已处理 1 .*冲突或失败 1/)).toBeVisible();
  await button('载入本批清单修正冲突').click();
  inputs[1]!.domain = group + '2.test';
  await field.fill(JSON.stringify(inputs));
  await button('重新预览未完成行').click();
  await button('确认执行 1 行').click();
  await expect(page.getByText(/已处理 2 .*冲突或失败 0/)).toBeVisible();
  await page.reload();
  await button('刷新待办').click();
  await page.getByLabel('按分组查看待办').selectOption(group);
  await expect(page.getByText(group + '1 · 内容待复核')).toBeVisible();
  page.once('dialog', (dialog) => void dialog.accept('验收员'));
  await button('认领').first().click();
  await expect(page.getByText(/等待 .*验收员/)).toBeVisible();
});
