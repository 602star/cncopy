import { NextResponse, type NextRequest } from 'next/server';

/**
 * 站点预览透传。
 *
 * 管理员预览链接形如 `/?preview=<token>`。此 proxy 把 query 里的 token 复制到
 * 请求头 `x-cncopy-preview`,供服务端 site-context 在 nodejs runtime 下验证并
 * 切换为按 siteId 解析。
 *
 * 这里**不做任何签名/密码学验证**,仅透传,因此 edge runtime 安全;真正的
 * HMAC 验证与站点解析在服务端组件(site-context)里完成。
 */

const PREVIEW_HEADER = 'x-cncopy-preview';
const PREVIEW_QUERY = 'preview';

export default function proxy(request: NextRequest): NextResponse {
  const token = request.nextUrl.searchParams.get(PREVIEW_QUERY);
  if (!token) return NextResponse.next();

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(PREVIEW_HEADER, token);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ['/((?!_next/).*)'],
};
