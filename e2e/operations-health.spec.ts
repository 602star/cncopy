import { test, expect } from '@playwright/test';
import { ADMIN_BASE_URL, WEB_BASE_URL, pageWithAdminSession } from './helpers';

test('网关故障剔除和恢复，健康列表中每节点唯一，后台显示最新状态', async ({ page, request }) => {
  const token = process.env.GATEWAY_INTERNAL_TOKEN;
  test.skip(!token, '需要本地测试网关上报令牌');
  await pageWithAdminSession(page, request);
  const marker = 'e2e-' + Date.now();
  const report = async (suffix: string, healthy: boolean, usage: number, bytes?: number) => {
    const res = await request.post(WEB_BASE_URL + '/api/router/metrics', {
      headers: { authorization: 'Bearer ' + token },
      data: {
        node_id: marker + suffix,
        endpoint: marker + suffix + '.test:8080',
        healthy,
        bandwidth_usage: usage,
        bytes_sent: bytes,
      },
    });
    expect(res.status()).toBe(200);
  };
  const candidates = async () => {
    const res = await request.get(WEB_BASE_URL + '/api/router');
    const { nodes } = await res.json();
    return nodes
      .map((n: { node_id: string }) => n.node_id)
      .filter((s: string) => s.startsWith(marker));
  };
  try {
    await report('a', true, 0.1);
    await report('b', true, 0.3);
    expect(await candidates()).toEqual([marker + 'a', marker + 'b']);
    await report('a', false, 0);
    expect(await candidates()).toEqual([marker + 'b']);
    await page.goto(ADMIN_BASE_URL + '/nodes');
    await expect(page.getByRole('row').filter({ hasText: marker + 'a' })).toContainText(
      '健康检查失败',
    );
    await report('b', false, 0);
    expect(await candidates()).toEqual([]);
    await report('a', true, 0.2);
    await report('a', true, 0.2);
    expect(await candidates()).toEqual([marker + 'a']);
    await report('c', true, -1, 100);
    // 路由按秒存储，等到下一秒再模拟大文件传输。
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await report('c', true, -1, 10_000_000_100);
    const { nodes } = await (await request.get(WEB_BASE_URL + '/api/router')).json();
    const busy = nodes.find((n: { node_id: string }) => n.node_id === marker + 'c');
    expect(busy.bandwidth_usage).toBe(1);
    expect(busy.effective_weight).toBe(1);
    const listed = await (await page.request.get(ADMIN_BASE_URL + '/api/nodes')).json();
    const entry = listed.nodes.find((n: { node_id: string }) => n.node_id === marker + 'c');
    const history = await page.request.get(
      ADMIN_BASE_URL + '/api/nodes/' + entry.id + '/metrics?limit=1',
    );
    expect((await history.json()).metrics[0].bandwidth_usage).toBe(1);
  } finally {
    const { nodes } = await (await page.request.get(ADMIN_BASE_URL + '/api/nodes')).json();
    for (const node of nodes.filter((n: { node_id: string }) => n.node_id.startsWith(marker))) {
      await page.request.patch(ADMIN_BASE_URL + '/api/nodes/' + node.id, {
        data: { enabled: false },
      });
    }
  }
});

test('告警中心展示监控事件，重复上报合并，恢复后可筛选', async ({ page, request }) => {
  const token = process.env.ALERTMANAGER_WEBHOOK_TOKEN;
  test.skip(!token, '需要本地测试告警令牌');
  const url = ADMIN_BASE_URL + '/api/alerts';
  expect((await request.get(url)).status()).toBe(401);
  const summary = '网关测试 ' + Date.now();
  const submit = async (status: string) => {
    const response = await request.post(url + '/alertmanager', {
      headers: { authorization: 'Bearer ' + token },
      data: {
        alerts: [
          {
            fingerprint: summary,
            status,
            annotations: { summary, description: '回环节点状态' },
            labels: { severity: 'critical' },
          },
        ],
      },
    });
    expect(response.status()).toBe(200);
    expect((await response.json()).delivered).toEqual([]);
  };
  await pageWithAdminSession(page, request);
  expect((await (await page.request.get(url)).json()).enabled).toBe(false);
  await submit('firing');
  await submit('firing');
  await page.goto(ADMIN_BASE_URL + '/alerts');
  await expect(page.getByRole('heading', { name: '告警中心' })).toBeVisible();
  const item = page.getByRole('listitem').filter({ hasText: summary });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('累计触发 2 次');
  await expect(item).toContainText('未发送通知');
  await submit('resolved');
  await page.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(item).toContainText('已恢复');
  await page.getByLabel('筛选告警').selectOption('critical');
  await expect(item).toHaveCount(0);
  await page.getByLabel('筛选告警').selectOption('resolved');
  await expect(item).toHaveCount(1);
});
