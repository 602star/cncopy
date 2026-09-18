import { test, expect } from '@playwright/test';
import { WEB_BASE_URL, adminCookieHeader, adminJson, getDemoSite } from './helpers';

/**
 * 用例:广告投放全链路 —— 后台建活动 + 挂广告位 → 前台真实渲染 → 点击走 /go/ad 记录并 302
 * → viewable 上报 → 统计接口读到 rendered / click / viewable 事件。
 *
 * 覆盖此前缺失的广告回归面:解析过滤(priority/creative 必填 image_url)、前台渲染与
 * 合规标识、点击落库与跳转、可见上报落地,以及事件经内存缓冲批量写后能被统计聚合读出。
 *
 * 依赖:seed 预置的标准广告位(ad_slots),以及 web/admin 共用同一控制库。
 */

const AD_SLOT = 'DOWNLOAD_TOP';
const AD_PATH = '/download';
const AD_TARGET = 'https://example.com/e2e-ad';
/** 固定名称/alt:同名活动复用,保证重复运行与失败重试都不会产生第二个同优先级候选。 */
const AD_NAME = 'E2E 广告回归';
const AD_ALT = 'e2e-ad-download-top';

test('广告:后台配置 → 前台渲染 → 点击/可见事件入库', async ({ page, request }) => {
  const cookie = await adminCookieHeader(request);
  const info = await getDemoSite(request, cookie);

  // --- 1. 后台:internal 图片活动(priority 顶格,确保压过同广告位的其他投放) ---
  // 幂等:同一广告位内所有候选在同一优先级档,投放由 weight 加权轮播决定;
  // 若重复运行/失败重试各建一条,前台会随机选中其一,断言必然抖动。
  const campaigns = await adminJson<{ campaigns: Array<{ id: number; name: string }> }>(
    request,
    'GET',
    '/api/ad-campaigns',
    cookie,
  );
  let campaignId = campaigns.body.campaigns.find((c) => c.name === AD_NAME)?.id;
  if (campaignId === undefined) {
    const campaign = await adminJson<{ id: number }>(request, 'POST', '/api/ad-campaigns', cookie, {
      name: AD_NAME,
      target_url: AD_TARGET,
      creative: { image_url: '/favicon.svg', alt: AD_ALT },
      priority: 1000,
      weight: 1,
    });
    expect(campaign.status, JSON.stringify(campaign.body)).toBe(201);
    campaignId = campaign.body.id;
  }
  expect(campaignId).toBeGreaterThan(0);

  // --- 2. 后台:把活动挂到 demo 站下载页顶部广告位(仅该路径生效),同样幂等 ---
  const placements = await adminJson<{
    placements: Array<{ id: number; campaign_id: number; site_id: number; slot_key: string }>;
  }>(request, 'GET', '/api/ad-placements', cookie);
  let placementId = placements.body.placements.find(
    (p) => p.campaign_id === campaignId && p.site_id === info.siteId && p.slot_key === AD_SLOT,
  )?.id;
  if (placementId === undefined) {
    const placement = await adminJson<{ id: number }>(
      request,
      'POST',
      '/api/ad-placements',
      cookie,
      {
        campaign_id: campaignId,
        site_id: info.siteId,
        slot_key: AD_SLOT,
        page_rule: AD_PATH,
      },
    );
    expect(placement.status, JSON.stringify(placement.body)).toBe(201);
    placementId = placement.body.id;
  }
  expect(placementId).toBeGreaterThan(0);

  // --- 3. 前台:下载页真实渲染(创意图片必须可加载,否则 AdUnit 破图自隐藏) ---
  await page.goto(`${WEB_BASE_URL}${AD_PATH}`);
  const adLink = page.locator(`a[href="/go/ad/${placementId}"]`);
  await expect(adLink).toBeVisible({ timeout: 15_000 });
  await expect(adLink.locator(`img[alt="${AD_ALT}"]`)).toBeVisible();
  // 合规标识:广告位必须带「广告」字样。
  await expect(page.locator('[aria-label="广告"]').first()).toBeVisible();

  // --- 4. 点击:走 /go/ad 记录 click 并 302 到投放目标 ---
  const clickRes = await request.get(`${WEB_BASE_URL}/go/ad/${placementId}`, { maxRedirects: 0 });
  expect(clickRes.status(), await clickRes.text()).toBe(302);
  expect(clickRes.headers()['location']).toBe(AD_TARGET);

  // --- 5. 可见上报:客户端 IntersectionObserver 的落地接口 ---
  const viewableRes = await request.post(`${WEB_BASE_URL}/api/ad/viewable`, {
    data: { placementId },
  });
  expect(viewableRes.status()).toBe(204);

  // --- 6. 事件入库(1s 批量 flush)并被统计聚合读出:轮询等待 ---
  await expect
    .poll(
      async () => {
        const { status, body } = await adminJson<{
          ads: { views: number; clicks: number; viewable: number; rendered: number };
        }>(request, 'GET', '/api/stats?range=all', cookie);
        if (status !== 200) return `HTTP ${status}`;
        const ok = body.ads.rendered > 0 && body.ads.clicks > 0 && body.ads.viewable > 0;
        return ok ? 'ok' : JSON.stringify(body.ads);
      },
      {
        timeout: 20_000,
        message: '广告 rendered / click / viewable 事件应最终入库并被统计读出',
      },
    )
    .toBe('ok');

  // --- 7. 「曝光」口径:必须等于 rendered(而非取不到的 view 事件,恒为 0) ---
  const stats = await adminJson<{ ads: { views: number; rendered: number } }>(
    request,
    'GET',
    '/api/stats?range=all',
    cookie,
  );
  expect(stats.status).toBe(200);
  expect(stats.body.ads.rendered).toBeGreaterThan(0);
  expect(stats.body.ads.views, '曝光应等于 rendered,不得恒为 0').toBe(stats.body.ads.rendered);
});
