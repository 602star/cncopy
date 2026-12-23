import { NextResponse, type NextRequest } from 'next/server';

/**
 * 站点预览透传(跨导航持久化)。
 *
 * 管理员预览链接形如 `/?preview=<token>`。此 proxy 负责:
 *  1. 首次请求带 `?preview=<token>` 时,把令牌写入 HttpOnly cookie
 *     `cncopy_preview`,并 307 重定向到去掉 `preview` 参数的干净 URL,
 *     避免令牌残留在地址栏 / 访问日志 / 分享链接里;
 *  2. `?preview=`(空值)显式清除预览状态;
 *  3. 之后每次请求(整页刷新或客户端路由触发的 RSC 请求)从 cookie 读令牌,
 *     透传请求头 `x-cncopy-preview`,供服务端 site-context 在 nodejs runtime
 *     下验证并切换为按 siteId 解析,使预览能跨页面导航保持。
 *
 * 这里**不做任何签名/密码学验证**,仅透传,因此 edge runtime 安全;真正的
 * HMAC 验证与站点解析在服务端组件(site-context)里完成。
 */

const PREVIEW_HEADER = 'x-cncopy-preview';
const PREVIEW_QUERY = 'preview';
const PREVIEW_COOKIE = 'cncopy_preview';

/** 与 packages/shared/src/preview.ts 的 PREVIEW_TTL_MS(1 小时)保持一致。 */
const PREVIEW_COOKIE_MAX_AGE_SECONDS = 60 * 60;

export default function proxy(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone();
  const tokenFromQuery = url.searchParams.get(PREVIEW_QUERY);

  // 显式退出:?preview= 空值 → 清除 cookie,并去掉 query。
  if (tokenFromQuery === '') {
    url.searchParams.delete(PREVIEW_QUERY);
    const response = NextResponse.redirect(url);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    response.cookies.delete(PREVIEW_COOKIE);
    return response;
  }

  // 首次进入预览:?preview=<token> → 固化到 cookie 并重定向到干净 URL。
  if (tokenFromQuery) {
    url.searchParams.delete(PREVIEW_QUERY);
    const response = NextResponse.redirect(url);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    response.cookies.set({
      name: PREVIEW_COOKIE,
      value: tokenFromQuery,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: PREVIEW_COOKIE_MAX_AGE_SECONDS,
      // 不强制 secure,兼容本地 http 预览(如 192.168.x.x);生产经反代走 https 时
      // 建议由网关统一处理 secure/HSTS。
    });
    return response;
  }

  // IndexNow 所有权校验文件：/<8-128位Key>.txt 自动重写到内部校验端点（多站点免配 Nginx）。
  if (
    url.pathname !== '/robots.txt' &&
    url.pathname !== '/llms.txt' &&
    /^\/[A-Za-z0-9-]{8,128}\.txt$/.test(url.pathname)
  ) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = '/api/indexnow-key';
    rewriteUrl.search = `?file=${encodeURIComponent(url.pathname.slice(1))}`;
    return NextResponse.rewrite(rewriteUrl);
  }

  // 常规请求:从 cookie 读令牌并透传为请求头。
  if (['/robots.txt', '/sitemap.xml', '/llms.txt', '/feed.xml'].includes(url.pathname) || url.pathname === '/api/search') {
    const clean = new Headers(request.headers);
    clean.delete(PREVIEW_HEADER);
    return NextResponse.next({ request: { headers: clean } });
  }

  const tokenFromCookie = request.cookies.get(PREVIEW_COOKIE)?.value;
  if (!tokenFromCookie) return NextResponse.next();

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(PREVIEW_HEADER, tokenFromCookie);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return response;
}

export const config = {
  matcher: ['/((?!_next/).*)'],
};
