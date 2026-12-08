import { NextResponse, type NextRequest } from 'next/server';

/**
 * Admin 写接口的 Origin / Fetch-Metadata 校验（依据 spec §14.3 CSRF 纵深防御）。
 *
 * 会话 Cookie 为 sameSite=lax，本就削弱跨站携带 Cookie 的能力；此处再加一层：
 *  - 仅对非安全方法的 /api 请求校验；
 *  - 若请求带 Origin，其 host 必须与请求 Host 一致（跨站 fetch 会带 Origin）；
 *  - 若请求不带 Origin 但带 Sec-Fetch-Site: cross-site，直接拒绝；
 *  - 未带 Origin 且无 Sec-Fetch-Site 的老式同源请求放行（有 sameSite 兜底）。
 *
 * 说明：proxy 内联极简 host 规范化，避免依赖 node / workspace 包。
 * 校验仅作纵深防御，不替代登录态的会话校验。
 */

function normalizeHostPort(input: string | null | undefined): string {
  if (!input) return '';
  // x-forwarded-host 可能包含逗号分隔的多级反代值，取最左侧原始 Host
  let h = (input.split(',')[0] ?? '').trim().toLowerCase();
  if (h.endsWith(':80') || h.endsWith(':443')) {
    h = h.slice(0, h.lastIndexOf(':'));
  }
  while (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

function originHostPort(origin: string | null | undefined): string | null {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return normalizeHostPort(u.host);
  } catch {
    return null;
  }
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export default function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  // 仅对 /api 写请求做校验。
  if (!pathname.startsWith('/api')) return NextResponse.next();
  if (!WRITE_METHODS.has(request.method)) return NextResponse.next();

  const rawOrigin = request.headers.get('origin');
  // 明确拒绝 sandboxed iframe 等发出的 Origin: null 写请求
  if (rawOrigin === 'null') {
    return NextResponse.json({ error: 'forbidden_origin' }, { status: 403 });
  }

  const forwardedHost = normalizeHostPort(request.headers.get('x-forwarded-host'));
  const directHost = normalizeHostPort(request.headers.get('host'));
  const origin = originHostPort(rawOrigin);
  const secFetchSite = (request.headers.get('sec-fetch-site') ?? '').toLowerCase();

  // 1. 带 Origin:必须与当前请求 Host（或反代透传的 X-Forwarded-Host）一致（含非默认端口）。
  if (rawOrigin !== null) {
    if (!origin) {
      return NextResponse.json({ error: 'forbidden_origin' }, { status: 403 });
    }
    const matchesDirect = Boolean(directHost) && origin === directHost;
    const matchesForwarded = Boolean(forwardedHost) && origin === forwardedHost;
    if ((directHost || forwardedHost) && !matchesDirect && !matchesForwarded) {
      return NextResponse.json({ error: 'forbidden_origin' }, { status: 403 });
    }
    return NextResponse.next();
  }

  // 2. 无 Origin,但 Fetch-Metadata 明确标注跨站 → 拒绝。
  if (secFetchSite === 'cross-site') {
    return NextResponse.json({ error: 'forbidden_cross_site' }, { status: 403 });
  }

  // 3. 其余(无 Origin 且非明确跨站)放行,由 sameSite 兜底。
  return NextResponse.next();
}

export const config = {
  matcher: '/api/:path*',
};
