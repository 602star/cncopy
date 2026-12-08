import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

function req(headers: Record<string, string>): Request {
  return new Request('http://example.test/', { headers });
}

describe('clientIp', () => {
  it('Cloudflare 代理优先取 CF-Connecting-IP', () => {
    expect(
      clientIp(
        req({
          'cf-connecting-ip': '203.0.113.5',
          'x-forwarded-for': '9.9.9.9, 203.0.113.5, 173.245.48.10',
          'x-real-ip': '173.245.48.10',
        }),
      ),
    ).toBe('203.0.113.5');
  });

  it('取 X-Forwarded-For 首个非可信代理 IP（跳过末尾私网与 CF 段）', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }))).toBe('1.2.3.4');
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9, 203.0.113.8, 173.245.48.10, 10.0.0.1' }))).toBe(
      '203.0.113.8',
    );
  });

  it('X-Forwarded-For 有空段或非法值时跳过', () => {
    expect(clientIp(req({ 'x-forwarded-for': ', 2.2.2.2' }))).toBe('2.2.2.2');
    expect(clientIp(req({ 'x-forwarded-for': 'not-an-ip, 2.2.2.2' }))).toBe('2.2.2.2');
  });

  it('回退 X-Real-IP', () => {
    expect(clientIp(req({ 'x-real-ip': '3.3.3.3' }))).toBe('3.3.3.3');
  });

  it('归一化 IPv4-mapped IPv6 与端口', () => {
    expect(clientIp(req({ 'x-real-ip': '::ffff:203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientIp(req({ 'x-forwarded-for': '203.0.113.10:54321' }))).toBe('203.0.113.10');
  });

  it('缺省或全为非法值时回退 unknown', () => {
    expect(clientIp(req({}))).toBe('unknown');
    expect(clientIp(req({ 'x-forwarded-for': 'invalid' }))).toBe('unknown');
  });
});
