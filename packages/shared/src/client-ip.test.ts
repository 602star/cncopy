import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractClientIp,
  isTrustedProxyIp,
  normalizeIp,
  parseTrustProxyMode,
} from './client-ip';

function req(headers: Record<string, string>): Request {
  return new Request('https://example.test/', { headers });
}

describe('normalizeIp', () => {
  it('校验并归一化 IPv4 / IPv6 与端口', () => {
    assert.equal(normalizeIp('203.0.113.5'), '203.0.113.5');
    assert.equal(normalizeIp(' 203.0.113.5:54321 '), '203.0.113.5');
    assert.equal(normalizeIp('"198.51.100.2"'), '198.51.100.2');
    assert.equal(normalizeIp('::ffff:203.0.113.5'), '203.0.113.5');
    assert.equal(normalizeIp('[::ffff:203.0.113.5]:443'), '203.0.113.5');
    assert.equal(normalizeIp('2001:0DB8:0000:0000:0000:0000:0000:0001'), '2001:db8::1');
    assert.equal(normalizeIp('[2001:db8::1]:8443'), '2001:db8::1');
    assert.equal(normalizeIp('::1'), '::1');
    assert.equal(normalizeIp('fe80::1%eth0'), 'fe80::1');
  });

  it('拒绝非法 IP 字符串', () => {
    assert.equal(normalizeIp(''), null);
    assert.equal(normalizeIp('unknown'), null);
    assert.equal(normalizeIp('999.1.1.1'), null);
    assert.equal(normalizeIp('01.2.3.4'), null);
    assert.equal(normalizeIp('1.2.3.4:99999'), null);
    assert.equal(normalizeIp('<script>alert(1)</script>'), null);
    assert.equal(normalizeIp('2001:db8:::1'), null);
  });
});

describe('isTrustedProxyIp', () => {
  it('默认识别回环、私网与 Cloudflare 回源段', () => {
    assert.equal(isTrustedProxyIp('127.0.0.1'), true);
    assert.equal(isTrustedProxyIp('::1'), true);
    assert.equal(isTrustedProxyIp('10.0.0.5'), true);
    assert.equal(isTrustedProxyIp('172.16.0.1'), true);
    assert.equal(isTrustedProxyIp('192.168.1.10'), true);
    assert.equal(isTrustedProxyIp('173.245.48.10'), true);
    assert.equal(isTrustedProxyIp('104.16.1.1'), true);
    assert.equal(isTrustedProxyIp('2606:4700::1'), true);
    assert.equal(isTrustedProxyIp('203.0.113.5'), false);
  });

  it('proxy 模式不信任 Cloudflare 公网段，仅信任内网与自定义 CIDR', () => {
    assert.equal(isTrustedProxyIp('173.245.48.10', { mode: 'proxy' }), false);
    assert.equal(isTrustedProxyIp('10.0.0.5', { mode: 'proxy' }), true);
    assert.equal(
      isTrustedProxyIp('198.51.100.10', { mode: 'proxy', trustedProxies: ['198.51.100.0/24'] }),
      true,
    );
  });

  it('off 模式不信任任何代理', () => {
    assert.equal(isTrustedProxyIp('127.0.0.1', { mode: 'off' }), false);
  });
});

describe('extractClientIp', () => {
  it('Cloudflare 代理/Tunnel 优先取 CF-Connecting-IP', () => {
    const r = req({
      'cf-connecting-ip': '203.0.113.5',
      'x-forwarded-for': '1.1.1.1, 203.0.113.5, 173.245.48.10',
      'x-real-ip': '173.245.48.10',
    });
    assert.equal(extractClientIp(r), '203.0.113.5');
    assert.equal(extractClientIp(r, { mode: 'cloudflare' }), '203.0.113.5');
  });

  it('支持 True-Client-IP', () => {
    const r = req({
      'true-client-ip': '2001:db8::42',
      'x-forwarded-for': '10.0.0.1',
    });
    assert.equal(extractClientIp(r), '2001:db8::42');
  });

  it('X-Forwarded-For 从右向左跳过可信代理，抵御客户端伪造左侧 IP', () => {
    // 攻击者伪造 9.9.9.9，真实客户端 203.0.113.5，经 CF 173.245.48.10 和 Nginx 10.0.0.2
    const r = req({
      'x-forwarded-for': '9.9.9.9, 203.0.113.5, 173.245.48.10, 10.0.0.2',
    });
    assert.equal(extractClientIp(r), '203.0.113.5');
  });

  it('多层外置反代配合 trustedProxies 跳过自定义代理 IP', () => {
    const r = req({
      'x-forwarded-for': '9.9.9.9, 203.0.113.8, 198.51.100.10, 10.0.0.2',
    });
    assert.equal(
      extractClientIp(r, { mode: 'proxy', trustedProxies: ['198.51.100.10'] }),
      '203.0.113.8',
    );
  });

  it('proxy 模式忽略客户端伪造的 CF-Connecting-IP', () => {
    const r = req({
      'cf-connecting-ip': '8.8.8.8',
      'true-client-ip': '8.8.4.4',
      'x-forwarded-for': '1.1.1.1, 203.0.113.7, 10.0.0.1',
      'x-real-ip': '203.0.113.7',
    });
    assert.equal(extractClientIp(r, { mode: 'proxy' }), '203.0.113.7');
  });

  it('支持自定义 REAL_IP_HEADER 最高优先级', () => {
    const r = req({
      'x-edge-client-ip': '198.51.100.99',
      'cf-connecting-ip': '203.0.113.5',
    });
    assert.equal(extractClientIp(r, { realIpHeader: 'X-Edge-Client-IP' }), '198.51.100.99');
  });

  it('X-Forwarded-For 全为内网地址时回退最左侧有效 IP', () => {
    const r = req({ 'x-forwarded-for': '192.168.1.50, 127.0.0.1' });
    assert.equal(extractClientIp(r), '192.168.1.50');
  });

  it('跳过空段与非法字符串，并回退 X-Real-IP', () => {
    assert.equal(extractClientIp(req({ 'x-forwarded-for': ', not-an-ip, 2.2.2.2' })), '2.2.2.2');
    assert.equal(
      extractClientIp(req({ 'x-forwarded-for': 'invalid', 'x-real-ip': '3.3.3.3' })),
      '3.3.3.3',
    );
    assert.equal(extractClientIp(req({})), null);
  });

  it('off 模式忽略所有转发头', () => {
    const r = req({
      'cf-connecting-ip': '203.0.113.5',
      'x-forwarded-for': '203.0.113.5',
      'x-real-ip': '203.0.113.5',
    });
    assert.equal(extractClientIp(r, { mode: 'off' }), null);
  });

  it('支持普通 Record headers（含数组值）', () => {
    assert.equal(
      extractClientIp({ 'X-Forwarded-For': ['9.9.9.9, 203.0.113.6', '10.0.0.1'] }),
      '203.0.113.6',
    );
  });

  it('parseTrustProxyMode 解析各类别名', () => {
    assert.equal(parseTrustProxyMode(undefined), 'auto');
    assert.equal(parseTrustProxyMode('cf'), 'cloudflare');
    assert.equal(parseTrustProxyMode('reverse-proxy'), 'proxy');
    assert.equal(parseTrustProxyMode('direct'), 'off');
  });
});
