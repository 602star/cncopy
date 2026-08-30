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

function normalizeHost(input: string | null | undefined): string {
  if (!input) return '';
  let h = input.trim().toLowerCase();
  const colon = h.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(h.slice(colon + 1))) h = h.slice(0, colon);
  while (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

function originHost(origin: string | null | undefined): string | null {
  if (!origin || origin === 'null') return null;
  try {
    return normalizeHost(new URL(origin).host);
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

  const host = normalizeHost(request.headers.get('host'));
  const origin = originHost(request.headers.get('origin'));
  const secFetchSite = (request.headers.get('sec-fetch-site') ?? '').toLowerCase();

  // 1. 带 Origin:必须是同源。
  if (origin !== null) {
    if (host && origin !== host) {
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
