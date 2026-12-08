/**
 * 真实客户端 IP 提取与代理信任模型（前后端/网关统一口径）。
 *
 * 纯 TypeScript 实现（无 node:* 依赖），兼容 Node.js / Edge / 测试环境。
 * 支持 Cloudflare 代理 / Cloudflare Tunnel / 多层 Nginx 反向代理：
 *
 * 1. `TRUST_PROXY_MODE`（缺省 `auto`）：
 *    - `auto` / `cloudflare`：信任回环/内网 + Cloudflare 官方回源段 + `TRUSTED_PROXY_CIDRS`。
 *      读取顺序：`REAL_IP_HEADER`（如配置）→ `CF-Connecting-IP` → `True-Client-IP`
 *      → `X-Forwarded-For`（从右往左跳过可信代理，防左侧伪造）→ `X-Real-IP`。
 *    - `proxy`：通用反向代理（无 Cloudflare）。忽略 `CF-Connecting-IP` / `True-Client-IP`
 *      （防客户端伪造 CF 头），仅信任回环/内网 + `TRUSTED_PROXY_CIDRS`，
 *      按 `REAL_IP_HEADER` → `X-Forwarded-For`（右向左）→ `X-Real-IP` 提取。
 *    - `off`：无反代，忽略所有转发头，返回 `null`。
 * 2. `TRUSTED_PROXY_CIDRS`：逗号分隔的额外可信反代 IP 或 CIDR（如外置 Nginx / SLB / CGNAT）。
 * 3. `REAL_IP_HEADER`：可选自定义最高优先级真实 IP 请求头名。
 * 4. 所有输出均经 IPv4/IPv6 合法性校验与归一化（去端口/方括号、`::ffff:a.b.c.d` → `a.b.c.d`、IPv6 小写压缩）。
 */

export type TrustProxyMode = 'auto' | 'cloudflare' | 'proxy' | 'off';

/** Cloudflare 官方回源 IPv4 CIDR（https://www.cloudflare.com/ips-v4）。 */
export const CLOUDFLARE_IPV4_CIDRS: readonly string[] = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];

/** Cloudflare 官方回源 IPv6 CIDR（https://www.cloudflare.com/ips-v6）。 */
export const CLOUDFLARE_IPV6_CIDRS: readonly string[] = [
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
];

/** 默认内置的本地/私网可信代理段（回环 + RFC1918 + 链路本地 + IPv6 ULA）。 */
export const INTERNAL_PROXY_CIDRS: readonly string[] = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
];

export interface ClientIpOptions {
  mode?: TrustProxyMode;
  trustedProxies?: readonly string[];
  realIpHeader?: string;
}

export type HeaderSource =
  | { headers: Headers }
  | Headers
  | Record<string, string | string[] | undefined>;

type ParsedCidr =
  | { family: 4; network: number; mask: number }
  | { family: 6; network: bigint; mask: bigint };

const IPV4_MAPPED_PREFIX = 0xffffn;
const IPV6_MAX = (1n << 128n) - 1n;

function parseIPv4(input: string): number | null {
  const parts = input.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (part.length === 0 || part.length > 3) return null;
    if (part.length > 1 && part[0] === '0') return null;
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function formatIPv4(n: number): string {
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

function parseIPv6(input: string): bigint | null {
  // 去除可能附带的 zone id（如 fe80::1%eth0）
  const zoneIdx = input.indexOf('%');
  const raw = zoneIdx >= 0 ? input.slice(0, zoneIdx) : input;
  if (!raw || !raw.includes(':')) return null;

  const doubleColonParts = raw.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string, allowIpv4Tail: boolean): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (allowIpv4Tail && i === tokens.length - 1 && tok.includes('.')) {
        const v4 = parseIPv4(tok);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseSide(doubleColonParts[0]!, false);
    const right = parseSide(doubleColonParts[1]!, true);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    const all = parseSide(doubleColonParts[0]!, true);
    if (!all || all.length !== 8) return null;
    groups = all;
  }

  let acc = 0n;
  for (const g of groups) {
    acc = (acc << 16n) | BigInt(g);
  }
  return acc;
}

function formatIPv6(n: bigint): string {
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) 统一解包为 IPv4
  if (n >> 32n === IPV4_MAPPED_PREFIX) {
    return formatIPv4(Number(n & 0xffffffffn));
  }

  const groups: number[] = new Array<number>(8);
  for (let i = 7; i >= 0; i--) {
    groups[i] = Number((n >> BigInt((7 - i) * 16)) & 0xffffn);
  }

  // RFC 5952：寻找最长的连续 0 段（长度 >= 2）进行 :: 压缩
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    bestStart = -1;
    bestLen = 0;
  }

  const hex = groups.map((g) => g.toString(16));
  if (bestStart === -1) {
    return hex.join(':');
  }
  const head = hex.slice(0, bestStart).join(':');
  const tail = hex.slice(bestStart + bestLen).join(':');
  return `${head}::${tail}`;
}

/**
 * 校验并归一化单个 IP 字符串。
 * 支持剥离首尾空白/引号、端口（`1.2.3.4:5678`、`[2001:db8::1]:443`）、
 * 解包 IPv4-mapped IPv6（`::ffff:1.2.3.4` → `1.2.3.4`）。非法值返回 `null`。
 */
export function normalizeIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s) return null;
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }
  if (!s) return null;

  // 处理 [ipv6] 或 [ipv6]:port
  if (s.startsWith('[')) {
    const close = s.indexOf(']');
    if (close < 0) return null;
    const inside = s.slice(1, close);
    const rest = s.slice(close + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return null;
    if (rest) {
      const port = Number(rest.slice(1));
      if (port < 1 || port > 65535) return null;
    }
    const v6 = parseIPv6(inside);
    return v6 === null ? null : formatIPv6(v6);
  }

  // 直接尝试 IPv4
  const v4 = parseIPv4(s);
  if (v4 !== null) return formatIPv4(v4);

  // 处理 ipv4:port（仅含单个冒号）
  const firstColon = s.indexOf(':');
  if (firstColon > 0 && s.indexOf(':', firstColon + 1) === -1) {
    const host = s.slice(0, firstColon);
    const portStr = s.slice(firstColon + 1);
    if (/^\d{1,5}$/.test(portStr)) {
      const port = Number(portStr);
      if (port >= 1 && port <= 65535) {
        const hostV4 = parseIPv4(host);
        if (hostV4 !== null) return formatIPv4(hostV4);
      }
    }
    return null;
  }

  // 尝试 IPv6
  const v6 = parseIPv6(s);
  if (v6 !== null) return formatIPv6(v6);

  return null;
}

function parseCidr(raw: string): ParsedCidr | null {
  const s = raw.trim();
  if (!s) return null;
  const slash = s.indexOf('/');
  const ipPart = slash >= 0 ? s.slice(0, slash).trim() : s;
  const prefixStr = slash >= 0 ? s.slice(slash + 1).trim() : null;

  const v4 = parseIPv4(ipPart);
  if (v4 !== null) {
    const prefix = prefixStr === null ? 32 : Number(prefixStr);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return { family: 4, network: (v4 & mask) >>> 0, mask };
  }

  const v6 = parseIPv6(ipPart);
  if (v6 !== null) {
    // 若传入 ::ffff:1.2.3.4 这类映射地址且无前缀，转 IPv4 匹配
    if (prefixStr === null && v6 >> 32n === IPV4_MAPPED_PREFIX) {
      const mapped = Number(v6 & 0xffffffffn) >>> 0;
      return { family: 4, network: mapped, mask: 0xffffffff };
    }
    const prefix = prefixStr === null ? 128 : Number(prefixStr);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128) return null;
    const mask = prefix === 0 ? 0n : (IPV6_MAX << BigInt(128 - prefix)) & IPV6_MAX;
    return { family: 6, network: v6 & mask, mask };
  }

  return null;
}

function compileCidrs(cidrs: readonly string[]): ParsedCidr[] {
  const out: ParsedCidr[] = [];
  for (const c of cidrs) {
    const parsed = parseCidr(c);
    if (parsed) out.push(parsed);
  }
  return out;
}

function matchesCidrs(normalizedIp: string, cidrs: readonly ParsedCidr[]): boolean {
  const v4 = parseIPv4(normalizedIp);
  if (v4 !== null) {
    for (const c of cidrs) {
      if (c.family === 4 && ((v4 & c.mask) >>> 0) === c.network) return true;
    }
    return false;
  }
  const v6 = parseIPv6(normalizedIp);
  if (v6 !== null) {
    for (const c of cidrs) {
      if (c.family === 6 && (v6 & c.mask) === c.network) return true;
    }
  }
  return false;
}

const INTERNAL_PARSED = compileCidrs(INTERNAL_PROXY_CIDRS);
const CLOUDFLARE_PARSED = compileCidrs([...CLOUDFLARE_IPV4_CIDRS, ...CLOUDFLARE_IPV6_CIDRS]);

/** 解析 TRUST_PROXY_MODE 字符串，非法值回退 `auto`。 */
export function parseTrustProxyMode(raw: string | undefined): TrustProxyMode {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'cloudflare':
    case 'cf':
      return 'cloudflare';
    case 'proxy':
    case 'reverse-proxy':
      return 'proxy';
    case 'off':
    case 'none':
    case 'direct':
    case 'false':
    case '0':
      return 'off';
    default:
      return 'auto';
  }
}

interface ResolvedConfig {
  mode: TrustProxyMode;
  trustedCidrs: ParsedCidr[];
  realIpHeader: string;
}

let cachedEnvKey = '';
let cachedEnvConfig: ResolvedConfig | null = null;

function readEnvConfig(): ResolvedConfig {
  const env: Record<string, string | undefined> =
    typeof process !== 'undefined' && process.env ? process.env : {};
  const modeRaw = env.TRUST_PROXY_MODE ?? '';
  const cidrsRaw = env.TRUSTED_PROXY_CIDRS ?? '';
  const headerRaw = env.REAL_IP_HEADER ?? '';
  const key = `${modeRaw}\0${cidrsRaw}\0${headerRaw}`;
  if (cachedEnvConfig && cachedEnvKey === key) {
    return cachedEnvConfig;
  }

  const mode = parseTrustProxyMode(modeRaw);
  const custom = cidrsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const trustedCidrs: ParsedCidr[] = [
    ...INTERNAL_PARSED,
    ...(mode === 'auto' || mode === 'cloudflare' ? CLOUDFLARE_PARSED : []),
    ...compileCidrs(custom),
  ];

  cachedEnvKey = key;
  cachedEnvConfig = {
    mode,
    trustedCidrs,
    realIpHeader: headerRaw.trim().toLowerCase(),
  };
  return cachedEnvConfig;
}

function buildConfig(options?: ClientIpOptions): ResolvedConfig {
  if (!options) return readEnvConfig();
  const base = readEnvConfig();
  const mode = options.mode ?? base.mode;
  const trustedCidrs: ParsedCidr[] = [
    ...INTERNAL_PARSED,
    ...(mode === 'auto' || mode === 'cloudflare' ? CLOUDFLARE_PARSED : []),
    ...(options.trustedProxies ? compileCidrs(options.trustedProxies) : []),
  ];
  // 未显式覆盖 trustedProxies 时保留环境变量中的自定义 CIDR
  if (!options.trustedProxies) {
    const env: Record<string, string | undefined> =
      typeof process !== 'undefined' && process.env ? process.env : {};
    const custom = (env.TRUSTED_PROXY_CIDRS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (custom.length > 0) {
      trustedCidrs.push(...compileCidrs(custom));
    }
  }
  return {
    mode,
    trustedCidrs,
    realIpHeader: (options.realIpHeader ?? base.realIpHeader).trim().toLowerCase(),
  };
}

/** 判断指定 IP 是否属于当前配置下的可信代理（内网/回环、Cloudflare、或自定义 CIDR）。 */
export function isTrustedProxyIp(rawIp: string, options?: ClientIpOptions): boolean {
  const ip = normalizeIp(rawIp);
  if (!ip) return false;
  const cfg = buildConfig(options);
  if (cfg.mode === 'off') return false;
  return matchesCidrs(ip, cfg.trustedCidrs);
}

function isHeadersLike(v: unknown): v is { get(name: string): string | null } {
  return typeof v === 'object' && v !== null && typeof (v as { get?: unknown }).get === 'function';
}

function readHeader(source: HeaderSource, name: string): string | null {
  const lower = name.toLowerCase();
  if (isHeadersLike(source)) {
    return source.get(lower);
  }
  if (typeof source === 'object' && source !== null && 'headers' in source && isHeadersLike(source.headers)) {
    return source.headers.get(lower);
  }
  const record = source as Record<string, string | string[] | undefined>;
  for (const [k, v] of Object.entries(record)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v.join(', ');
      return v ?? null;
    }
  }
  return null;
}

/**
 * 从 HTTP 请求或请求头中提取真实客户端 IP。
 *
 * - `mode=off`：忽略所有代理头，返回 `null`。
 * - `mode=auto|cloudflare`：`REAL_IP_HEADER` → `CF-Connecting-IP` → `True-Client-IP`
 *   → `X-Forwarded-For`（从右往左跳过可信代理）→ `X-Real-IP`。
 * - `mode=proxy`：`REAL_IP_HEADER` → `X-Forwarded-For`（从右往左跳过可信代理）→ `X-Real-IP`。
 */
export function extractClientIp(source: HeaderSource, options?: ClientIpOptions): string | null {
  const cfg = buildConfig(options);
  if (cfg.mode === 'off') return null;

  if (cfg.realIpHeader) {
    const custom = normalizeIp(readHeader(source, cfg.realIpHeader));
    if (custom) return custom;
  }

  if (cfg.mode === 'auto' || cfg.mode === 'cloudflare') {
    const cf = normalizeIp(readHeader(source, 'cf-connecting-ip'));
    if (cf) return cf;
    const trueClient = normalizeIp(readHeader(source, 'true-client-ip'));
    if (trueClient) return trueClient;
  }

  const xff = readHeader(source, 'x-forwarded-for');
  if (xff) {
    const ips: string[] = [];
    for (const part of xff.split(',')) {
      const normalized = normalizeIp(part);
      if (normalized) ips.push(normalized);
    }
    if (ips.length > 0) {
      // 从右往左寻找第一个非可信代理 IP，抵御客户端在 XFF 左侧注入伪造 IP
      for (let i = ips.length - 1; i >= 0; i--) {
        const candidate = ips[i]!;
        if (!matchesCidrs(candidate, cfg.trustedCidrs)) {
          return candidate;
        }
      }
      // 链路全部为内网/可信地址（如本地联调/内网访问）时回退最左侧有效 IP
      return ips[0]!;
    }
  }

  const realIp = normalizeIp(readHeader(source, 'x-real-ip'));
  if (realIp) return realIp;

  return null;
}
