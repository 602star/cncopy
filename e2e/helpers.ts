import { request as pwRequest, type APIRequestContext, type Page } from '@playwright/test';

/**
 * E2E 共享辅助:admin 登录(直登 API 拿会话 cookie)、seed 侧数据准备。
 *
 * admin 登录走 UI 属于「登录 → 运维页快照加载」用例本身;其余用例直接调
 * /api/auth/login 复用会话,避免每条用例重复走登录表单拖慢套件。
 *
 * 注意:Playwright 的 page.context().request 与 test.request 是独立 storageState,
 * cookie 不会自动互通。因此这里统一返回 cookie 头字符串,由调用方显式携带;
 * page 侧则用 addCookies 注入(同一 context 内 page 导航自动带 cookie)。
 */

export const ADMIN_BASE_URL = process.env.E2E_ADMIN_BASE_URL ?? 'http://127.0.0.1:3457';
export const WEB_BASE_URL = process.env.E2E_WEB_BASE_URL ?? 'http://127.0.0.1:3456';
export const GATEWAY_BASE_URL = process.env.E2E_GATEWAY_BASE_URL ?? 'http://127.0.0.1:3458';

/** 手动上传资产的演示内容（与 ensureDemoAsset 落盘字节一致，供下载断言复用）。 */
export const DEMO_ASSET_PAYLOAD = 'cncopy-e2e-demo-payload';

/** E2E 专用的管理员密码:CI 通过 ADMIN_PASSWORD 注入;本地 dev 未配置时回退默认密码。 */
export function adminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? 'cncopy-dev-admin';
}

/** 登录 admin 并返回 cookie 头字符串(形如 "cncopy_admin_session=...")。使用独立 context 避免污染测试的匿名 request cookie jar。 */
export async function adminCookieHeader(_request?: APIRequestContext): Promise<string> {
  void _request;
  const ctx = await pwRequest.newContext();
  try {
    const res = await ctx.post(`${ADMIN_BASE_URL}/api/auth/login`, {
      data: { username: 'admin', password: adminPassword() },
    });
    if (res.status() !== 200) {
      throw new Error(`admin login failed: HTTP ${res.status()} ${await res.text()}`);
    }
    const setCookie = res.headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => (h.value.split(';')[0] ?? '').trim())
      .filter(Boolean);
    if (setCookie.length === 0) throw new Error('admin login returned no cookie');
    return setCookie.join('; ');
  } finally {
    await ctx.dispose();
  }
}

/** 把 admin 会话注入 page 的 context(page 导航将自动携带)。 */
export async function pageWithAdminSession(page: Page, request: APIRequestContext): Promise<void> {
  const cookieHeader = await adminCookieHeader(request);
  const first = cookieHeader.split(';')[0] ?? '';
  const eq = first.indexOf('=');
  const name = first.slice(0, eq);
  const value = first.slice(eq + 1);
  await page.context().addCookies([{ name, value, url: ADMIN_BASE_URL }]);
}

/** 带 admin 会话的 GET/POST JSON 辅助。 */
export async function adminJson<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST',
  path: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await request.fetch(`${ADMIN_BASE_URL}${path}`, {
    method,
    headers: { cookie },
    data: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status(), body: (await res.json().catch(() => ({}))) as T };
}

/** 演示租户的站点与资产信息(由 seed 预置:demo-project / demo.example.cn)。 */
export interface DemoSiteInfo {
  projectId: number;
  siteId: number;
}

/** 读取 seed 预置的 demo 站点 ID(经 admin API,要求已登录)。 */
export async function getDemoSite(request: APIRequestContext, cookie: string): Promise<DemoSiteInfo> {
  const { status, body } = await adminJson<{ projects?: Array<{ id: number; key: string }> }>(
    request,
    'GET',
    '/api/projects',
    cookie,
  );
  if (status !== 200) throw new Error(`list projects failed: HTTP ${status}`);
  const demo = body.projects?.find((p) => p.key === 'demo-project');
  if (!demo) throw new Error('demo-project not found; did you run `pnpm --filter @cncopy/db seed`?');

  const siteRes = await adminJson<{ sites?: Array<{ id: number; domain: string }> }>(
    request,
    'GET',
    `/api/sites?project_id=${demo.id}`,
    cookie,
  );
  const site = siteRes.body.sites?.find((s) => s.domain === 'demo.example.cn');
  if (!site) throw new Error('demo site (demo.example.cn) not found');

  return { projectId: demo.id, siteId: site.id };
}

/** 确保 demo 项目下存在一个带资产的 ACTIVE release(幂等),返回资产 ID。 */
export async function ensureDemoAsset(
  request: APIRequestContext,
  cookie: string,
  info: DemoSiteInfo,
): Promise<number> {
  const list = await adminJson<{ releases?: Array<{ id: number; tag: string }> }>(
    request,
    'GET',
    `/api/releases?project_id=${info.projectId}`,
    cookie,
  );
  const existing = list.body.releases?.find((r) => r.tag === 'v1.0.0-e2e');

  let releaseId: number;
  if (existing) {
    releaseId = existing.id;
  } else {
    const create = await adminJson<{ id: number }>(
      request,
      'POST',
      '/api/releases',
      cookie,
      {
        project_id: info.projectId,
        tag: 'v1.0.0-e2e',
        name: 'E2E Demo Release',
        body: 'seed by e2e',
        prerelease: false,
      },
    );
    if (create.status !== 201) {
      throw new Error(`create release failed: HTTP ${create.status} ${JSON.stringify(create.body)}`);
    }
    releaseId = create.body.id;
  }

  // 先查详情复用已有文件，避免重复传输测试包。
  const detail = await adminJson<{ assets?: Array<{ id: number; name: string }> }>(
    request,
    'GET',
    `/api/releases/${releaseId}`,
    cookie,
  );
  const existingAsset = detail.body.assets?.find((a) => a.name === 'cncopy-e2e-demo.exe');
  if (existingAsset) return existingAsset.id;

  const res = await request.fetch(`${ADMIN_BASE_URL}/api/releases/${releaseId}`, {
    method: 'POST',
    headers: {
      cookie,
      'content-type': 'application/octet-stream',
      'x-file-name': encodeURIComponent('cncopy-e2e-demo.exe'),
    },
    data: Buffer.from(DEMO_ASSET_PAYLOAD),
  });
  if (res.status() !== 201) {
    throw new Error(`upload asset failed: HTTP ${res.status()} ${await res.text()}`);
  }
  const asset = (await res.json()) as { id: number };
  return asset.id;
}
