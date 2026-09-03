// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import proxy from './proxy';

/**
 * proxy.ts(站点预览透传中间件)单元测试。
 *
 * 覆盖三条分支:
 *  1. 首次进入 —— `?preview=<token>` 固化到 HttpOnly cookie 并 307 到干净 URL;
 *  2. 显式退出 —— `?preview=`(空值)清除 cookie 并重定向;
 *  3. 常规请求 —— 有 cookie 时透传 `x-cncopy-preview` 请求头,无则原样放行。
 *
 * 使用 node 环境(而非默认 jsdom),以拿到原生 Request/Response/Headers。
 */

const BASE = 'http://example.com';

function makeRequest(url: string, cookie?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return new NextRequest(url, { headers });
}

describe('proxy 预览透传', () => {
  it('首次进入:固化 cookie 并 307 重定向到干净 URL', () => {
    const res = proxy(makeRequest(`${BASE}/download?preview=abc123`));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${BASE}/download`);

    const cookie = res.cookies.get('cncopy_preview');
    expect(cookie?.value).toBe('abc123');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.path).toBe('/');
  });

  it('显式退出:?preview= 空值清除 cookie 并重定向', () => {
    const res = proxy(makeRequest(`${BASE}/download?preview=`));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${BASE}/download`);

    // 清除后的 cookie 值应为空(而非保留原 token)。
    expect(res.cookies.get('cncopy_preview')?.value ?? '').toBe('');
  });

  it('透传:携带 cookie 时把令牌写入请求头', () => {
    const res = proxy(makeRequest(`${BASE}/releases`, 'cncopy_preview=abc123'));

    expect(res.status).toBe(200);
    // NextResponse.next({ request: { headers } }) 会把透传头写到响应头
    // `x-middleware-request-<key>`,供后续中间件/路由读取。
    expect(res.headers.get('x-middleware-request-x-cncopy-preview')).toBe('abc123');
  });

  it('无令牌:原样放行,不重定向、不设 header', () => {
    const res = proxy(makeRequest(`${BASE}/faq`));

    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-cncopy-preview') ?? null).toBeNull();
  });
});
