import { test, expect } from '@playwright/test';
import { ADMIN_BASE_URL, WEB_BASE_URL, adminCookieHeader, adminJson, getDemoSite } from './helpers';

/**
 * 用例:站点预览令牌全链路 —— 后台为未上线站点签发令牌 → 前台按 siteId 渲染 DRAFT 站
 * → 跨页导航保持预览态 → 退出预览回到 Host 解析结果 → 伪造令牌不生效(站点与提示条均不切换)。
 *
 * 覆盖此前缺失的预览回归面。预览是「未上线站点交付前自检」的关键路径:
 * 既有域名(DRAFT)按 Host 访问必须 404,只有持签名令牌才能看到内容。
 *
 * 依赖:PREVIEW_SECRET(未配置时回退 TICKET_SIGNING_SECRET),admin 与 web 必须一致。
 */

test.describe('站点预览令牌', () => {
  test('DRAFT 站按 Host 不可见 → 令牌可见 → 退出/伪造令牌均不泄漏', async ({ page, request }) => {
    const cookie = await adminCookieHeader(request);
    const info = await getDemoSite(request, cookie);
    const uniq = Date.now().toString(36);
    const domain = `preview-e2e-${uniq}.example.cn`;
    const brand = `预览测试站-${uniq}`;

    // --- 1. 建站点(admin 新建默认 DRAFT):品牌名唯一,便于断言确实切到了该站 ---
    const created = await adminJson<{ id: number; status: string }>(
      request,
      'POST',
      '/api/sites',
      cookie,
      { project_id: info.projectId, domain, brand_name: brand, name_zh: brand },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.status).toBe('DRAFT');
    const siteId = created.body.id;

    // --- 2. 绑定域名:域名已存在但站点未上线,按 Host 访问必须 404(绝不 fallback) ---
    const host = await adminJson<{ id: number }>(request, 'POST', '/api/hosts', cookie, {
      site_id: siteId,
      hostname: domain,
      host_type: 'PRIMARY',
      is_canonical: true,
    });
    expect(host.status, JSON.stringify(host.body)).toBe(201);

    const blocked = await request.get(`${WEB_BASE_URL}/api/site`, { headers: { host: domain } });
    expect(blocked.status(), 'DRAFT 站按 Host 访问应 404').toBe(404);

    // --- 3. 后台签发预览令牌(带过期时间,HMAC 签名) ---
    const tokenRes = await adminJson<{ token: string; expires_at: string }>(
      request,
      'POST',
      '/api/preview-token',
      cookie,
      { siteId },
    );
    expect(tokenRes.status, JSON.stringify(tokenRes.body)).toBe(200);
    const token = tokenRes.body.token;
    expect(token).toBeTruthy();
    expect(Number.isNaN(Date.parse(tokenRes.body.expires_at))).toBe(false);

    // --- 4. 打开预览链接:令牌固化到 HttpOnly cookie,地址栏不残留 ---
    await page.goto(`${WEB_BASE_URL}/?preview=${encodeURIComponent(token)}`);
    await expect(page.getByText('预览 · Preview')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('banner').getByText(brand).first()).toBeVisible();
    expect(page.url()).not.toContain('preview=');

    const previewCookie = (await page.context().cookies(WEB_BASE_URL)).find(
      (c) => c.name === 'cncopy_preview',
    );
    expect(previewCookie?.value).toBe(token);
    expect(previewCookie?.httpOnly).toBe(true);

    // --- 5. 跨页导航保持预览态(预览按 siteId 解析,不受 Host 影响) ---
    await page.goto(`${WEB_BASE_URL}/download`);
    await expect(page.getByText('预览 · Preview')).toBeVisible();
    await expect(page.getByRole('banner').getByText(brand).first()).toBeVisible();

    // --- 6. 退出预览:cookie 清除,回到 Host 解析出的正式站 ---
    await page.getByRole('link', { name: '退出预览' }).click();
    await expect(page.getByText('预览 · Preview')).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole('banner').getByText('演示项目中文站').first()).toBeVisible();
    expect(
      (await page.context().cookies(WEB_BASE_URL)).some((c) => c.name === 'cncopy_preview'),
    ).toBe(false);

    // --- 7. 伪造令牌不切换站点(签名校验失败 → 回落 Host 解析,不泄漏 DRAFT 站) ---
    await page.goto(`${WEB_BASE_URL}/?preview=${encodeURIComponent(`${token}x`)}`);
    await expect(page.getByRole('banner').getByText('演示项目中文站').first()).toBeVisible();
    await expect(page.getByRole('banner').getByText(brand)).toHaveCount(0);
    // 提示条同样不得出现:令牌未通过校验,提示「预览模式」会误导管理员。
    await expect(page.getByText('预览 · Preview')).toBeHidden();

    // 后台预览令牌接口本身也要求登录。
    const anon = await request.post(`${ADMIN_BASE_URL}/api/preview-token`, { data: { siteId } });
    expect(anon.status(), '未登录不得签发预览令牌').toBe(401);
  });
});
