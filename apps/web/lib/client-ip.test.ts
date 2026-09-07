import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

function req(headers: Record<string, string>): Request {
  return new Request('http://example.test/', { headers });
}

describe('clientIp', () => {
  it('取 X-Forwarded-For 首个非空段', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }))).toBe('1.2.3.4');
  });

  it('X-Forwarded-For 有空段时跳过空段', () => {
    expect(clientIp(req({ 'x-forwarded-for': ', 2.2.2.2' }))).toBe('2.2.2.2');
  });

  it('回退 X-Real-IP', () => {
    expect(clientIp(req({ 'x-real-ip': '3.3.3.3' }))).toBe('3.3.3.3');
  });

  it('两者都缺省回退 unknown', () => {
    expect(clientIp(req({}))).toBe('unknown');
  });
});
