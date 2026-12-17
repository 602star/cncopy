import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  ADMIN_BASE_URL,
  WEB_BASE_URL,
  adminCookieHeader,
  getDemoSite,
  ensureDemoAsset,
  pageWithAdminSession,
  DEMO_ASSET_PAYLOAD,
} from './helpers';

test('教程到直链的会话漏斗、免费待下载与外部跳转保持独立口径', async ({ page, request }) => {
  const cookie = await adminCookieHeader(request);
  const info = await getDemoSite(request, cookie);
  const assetId = await ensureDemoAsset(request, cookie, info);
  const headers = { cookie, 'Content-Type': 'application/json' };
  const stamp = Date.now();
  const address = new URL(WEB_BASE_URL);
  const host = address.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  address.hostname = host;
  const web = address.origin;
  const created = await request.post(`${ADMIN_BASE_URL}/api/sites`, {
    headers,
    data: {
      project_id: info.projectId,
      domain: `conversions-${stamp}.example.cn`,
      slug: `e2e-bundle-conversions-${stamp}`,
    },
  });
  expect(created.status()).toBe(201);
  const site = await created.json();
  const active = await request.patch(`${ADMIN_BASE_URL}/api/sites/${site.id}`, {
    headers,
    data: { status: 'ACTIVE' },
  });
  expect(active.status()).toBe(200);
  // 使用另一种本机主机名，避免 macOS 不接受额外 127/8 地址；仅调整独立测试库。
  const hostList = await (await request.get(`${ADMIN_BASE_URL}/api/hosts`, { headers })).json();
  const previousHost = hostList.hosts.find((item: { hostname: string }) => item.hostname === host);
  expect(previousHost).toBeTruthy();
  const resolvedId = async () => (await (await request.get(web + '/api/site')).json()).site_id;
  expect(await resolvedId()).toBe(previousHost.site_id);
  const binding = await request.patch(`${ADMIN_BASE_URL}/api/hosts/${previousHost.id}`, {
    headers,
    data: { site_id: site.id },
  });
  expect(binding.status()).toBe(200);
  let panId: number | undefined;
  try {
    // 不等待旧缓存超时，改绑后第一个请求就必须属于新站。
    expect(await resolvedId()).toBe(site.id);
    const contentUrl = `${ADMIN_BASE_URL}/api/sites/${site.id}/content`;
    const initial = await (await request.get(`${contentUrl}?mode=editor`, { headers })).json();
    const slug = `guide-${stamp}`;
    const content = structuredClone(initial.content);
    content.articles = [
      {
        slug,
        title: '下载转化验收教程',
        description: '教程归因',
        body: '安装与下载说明。',
        keywords: [],
        publishedAt: '',
      },
    ];
    const saved = await (
      await request.put(contentUrl, { headers, data: { version: initial.version, content } })
    ).json();
    const published = await request.post(contentUrl, {
      headers,
      data: { action: 'publish', version: saved.version, revision_id: saved.draftRevisionId },
    });
    expect(published.status()).toBe(200);
    const stats = async () => {
      const result = await request.get(`${ADMIN_BASE_URL}/api/stats?range=all&site_id=${site.id}`, {
        headers,
      });
      expect(result.status()).toBe(200);
      return result.json();
    };
    // A refresh in the same anonymous session does not create another tutorial visit.
    const visitResponse = page.waitForResponse((response) =>
      response.url().endsWith('/api/conversions/visit'),
    );
    await page.goto(`${web}/guides/${slug}`);
    expect((await visitResponse).status()).toBe(200);
    const reloadVisit = page.waitForResponse((response) =>
      response.url().endsWith('/api/conversions/visit'),
    );
    await page.reload();
    expect((await reloadVisit).status()).toBe(200);
    expect((await stats()).conversions.funnel.visits).toBe(1);
    await page.getByRole('link', { name: '立即下载 →', exact: true }).click();
    await expect(page).toHaveURL(`${web}/download?ref=${slug}`);
    await expect(page.getByRole('heading', { name: '下载', exact: true })).toBeVisible();
    expect((await stats()).conversions.funnel.clicked).toBe(1);
    const batch = await (
      await request.post(`${ADMIN_BASE_URL}/api/redeem-batches`, {
        headers,
        data: {
          name: `analytics-${stamp}`,
          quantity: 1,
          site_id: site.id,
          max_uses: 1,
          scope_type: 'site',
        },
      })
    ).json();
    const assetCard = page.locator('li', { hasText: 'cncopy-e2e-demo.exe' }).first();
    await assetCard.getByRole('button', { name: '高速直链下载' }).click();
    await assetCard.getByPlaceholder('输入兑换码').fill(batch.codes[0]);
    await assetCard.getByRole('button', { name: '兑换', exact: true }).click();
    const link = assetCard.getByRole('link', { name: '下载文件', exact: true });
    await expect(link).toBeVisible();
    const href = (await link.getAttribute('href'))!;
    const first = await page.context().request.get(href);
    expect(first.status()).toBe(200);
    expect((await first.body()).toString()).toBe(DEMO_ASSET_PAYLOAD);
    const retry = await page.context().request.get(href);
    expect(retry.status()).toBe(200);
    await expect
      .poll(async () => (await stats()).conversions.funnel)
      .toEqual({ visits: 1, clicked: 1, issued: 1, started: 1, succeeded: 1, github: 0, pan: 0 });
    await expect.poll(async () => (await stats()).downloads.total).toBe(2);
    // Free claims that are still valid are pending, not abandoned. A replay cannot add a grant.
    const settings = await (
      await request.get(`${ADMIN_BASE_URL}/api/settings`, { headers })
    ).json();
    const changed = {
      'free_direct.enabled': 'true',
      'free_direct.turnstile_enabled': 'false',
      'free_direct.max_uses': '3',
      'free_direct.max_file_mb': '0',
    };
    try {
      const enabled = await request.put(`${ADMIN_BASE_URL}/api/settings`, {
        headers,
        data: { settings: changed },
      });
      expect(enabled.status()).toBe(200);
      const claimHeaders = { 'Idempotency-Key': randomUUID() };
      const claim = await page
        .context()
        .request.post(`${web}/api/free-ticket`, {
          headers: claimHeaders,
          data: { asset_id: assetId, ref: slug },
        });
      expect(claim.status(), await claim.text()).toBe(200);
      const claimed = await claim.json();
      const replay = await page
        .context()
        .request.post(`${web}/api/free-ticket`, {
          headers: claimHeaders,
          data: { asset_id: assetId, ref: slug },
        });
      expect((await replay.json()).ticket).toBe(claimed.ticket);
      const free = (await stats()).conversions.freeDirect;
      expect(free).toMatchObject({
        issued: 1,
        started: 0,
        expiredUnused: 0,
        pendingUnused: 1,
        settled: 0,
        unusedRate: null,
      });
    } finally {
      await request.put(`${ADMIN_BASE_URL}/api/settings`, {
        headers,
        data: {
          settings: Object.fromEntries(
            Object.keys(changed).map((key) => [key, settings.settings[key]]),
          ),
        },
      });
    }
    const pan = await request.post(`${ADMIN_BASE_URL}/api/pan-distributions`, {
      headers,
      data: {
        project_id: info.projectId,
        provider: 'TERABOX',
        url: 'https://www.terabox.com/s/test-conversions',
      },
    });
    expect(pan.status()).toBe(201);
    const distribution = await pan.json();
    panId = distribution.id;
    const jump = await page
      .context()
      .request.get(`${web}/go/pan/${distribution.id}?ref=${slug}`, { maxRedirects: 0 });
    expect(jump.status()).toBe(302);
    await expect.poll(async () => (await stats()).conversions.funnel.pan).toBe(1);
    expect((await stats()).conversions.funnel.succeeded).toBe(1);
    // Neither a draft nor preview browsing may feed public analytics.
    const token = await (
      await request.post(`${ADMIN_BASE_URL}/api/preview-token`, {
        headers,
        data: { siteId: site.id },
      })
    ).json();
    await page.goto(`${web}/guides/${slug}?preview=${encodeURIComponent(token.token)}`);
    const previewVisit = await page
      .context()
      .request.post(`${web}/api/conversions/visit`, { data: { slug } });
    expect(previewVisit.status()).toBe(204);
    expect((await stats()).conversions.funnel.visits).toBe(1);
    // New analytics panels, site filter and custom dates are usable in the Admin.
    await pageWithAdminSession(page, request);
    await page.goto(`${ADMIN_BASE_URL}/stats`);
    await page.getByRole('combobox', { name: '筛选站点' }).selectOption(String(site.id));
    await expect(page.getByRole('heading', { name: '教程转化漏斗' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: '下载转化验收教程' })).toBeVisible();
    await page.getByRole('button', { name: '自定义', exact: true }).click();
    await expect(page.getByLabel('开始日期（上海）')).toBeVisible();
    await expect(page.getByRole('button', { name: '导出 CSV' })).toBeEnabled();
    await page.screenshot({
      path: test.info().outputPath('conversions-stats.png'),
      fullPage: true,
      animations: 'disabled',
    });
    for (const query of [
      'range=invalid',
      'range=all&site_id=invalid',
      'range=custom&from=bad&to=bad',
    ]) {
      expect(
        (await request.get(`${ADMIN_BASE_URL}/api/stats?${query}`, { headers })).status(),
      ).toBe(400);
    }
  } finally {
    if (panId) await request.delete(`${ADMIN_BASE_URL}/api/pan-distributions/${panId}`, { headers });
    await request
      .patch(`${ADMIN_BASE_URL}/api/hosts/${previousHost.id}`, {
        headers,
        data: { site_id: previousHost.site_id },
      })
      .catch(() => {});
    expect(await resolvedId()).toBe(previousHost.site_id);
  }
});
