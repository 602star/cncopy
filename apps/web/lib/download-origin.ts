import type { ResolvedSite } from '@cncopy/site-config';
import { loadConfig } from '@cncopy/config';

/**
 * 兑换码下载直链 origin(含协议)解析。
 *
 * 生产环境 web 站点与下载网关是不同域名：直链必须指向
 * `sites.download_domain`(回退 `sites.domain`)。但本地开发时
 * (`pnpm dev` 经 localhost / 127.0.0.1 / 局域网私有 IP 访问)站点配置里
 * 仍是正式域名，若照搬会跳到线上下载域名。此时应指向本地 gateway
 * (`http://<host>:8080`,端口由 GATEWAY_PORT 覆盖)。
 */

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

/** 解析 IPv4 为 32 位无符号整数，非法返回 null。 */
function parseIPv4(hostname: string): number | null {
  // 兼容 IPv4-mapped IPv6(::ffff:192.168.1.2)。
  let h = hostname.toLowerCase();
  if (h.startsWith('::ffff:')) h = h.slice('::ffff:'.length);
  const parts = h.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

/** 是否为私有 / 回环 / 链路本地 IPv4 段(RFC 1918 / 6598 / 3927 / 1122)。 */
function isPrivateIPv4(hostname: string): boolean {
  const n = parseIPv4(hostname);
  if (n === null) return false;
  return (
    (n >= 0x0a000000 && n <= 0x0affffff) || // 10.0.0.0/8
    (n >= 0xac100000 && n <= 0xac1fffff) || // 172.16.0.0/12
    (n >= 0xc0a80000 && n <= 0xc0a8ffff) || // 192.168.0.0/16
    (n >= 0x7f000000 && n <= 0x7fffffff) || // 127.0.0.0/8 回环
    (n >= 0xa9fe0000 && n <= 0xa9feffff) || // 169.254.0.0/16 链路本地
    (n >= 0x64400000 && n <= 0x647fffff)    // 100.64.0.0/10 CGNAT
  );
}

/** 从 Host 头提取 hostname(去端口、去 IPv6 方括号、小写)。 */
export function hostnameOf(host: string | null | undefined): string {
  if (!host) return '';
  let h = host.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end > 0) return h.slice(1, end);
  }
  const colon = h.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(h.slice(colon + 1))) h = h.slice(0, colon);
  return h;
}

/** 是否为本地开发 Host(localhost / 回环 / 私有 IP / 链路本地)。 */
export function isLocalHost(host: string | null | undefined): boolean {
  const hostname = hostnameOf(host);
  if (!hostname) return false;
  if (LOCAL_HOSTNAMES.has(hostname)) return true;
  return isPrivateIPv4(hostname);
}

/** 本地 gateway 端口(默认 8080,与 download-gateway 默认一致)。 */
function localGatewayPort(): string {
  const raw = loadConfig().GATEWAY_PORT;
  return raw && /^\d+$/.test(raw) ? raw : '8080';
}

/**
 * 解析兑换码下载直链的 origin(含协议,不含末尾斜杠)。
 * 本地开发 → `http://<hostname>:<gateway端口>`;生产 → `https://<download_domain ?? domain>`。
 */
export function resolveDownloadOrigin(
  site: ResolvedSite,
  host: string | null | undefined,
  protocol?: string | null,
): string {
  if (isLocalHost(host)) {
    const hostname = hostnameOf(host) || 'localhost';
    const port = localGatewayPort();
    const samePort = host?.endsWith(':' + port);
    return `${samePort && protocol === 'https' ? 'https' : 'http'}://${hostname}:${port}`;
  }
  const domain = site.downloadDomain ?? site.domain;
  return `https://${domain}`;
}
