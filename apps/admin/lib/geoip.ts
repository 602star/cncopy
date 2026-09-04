/**
 * 离线 IP 地理反查（登录日志的来源地址）。
 *
 * 使用 ip2region 的离线数据库（数据随 npm 包分发，约 11MB，IPv4+IPv6），
 * 对中国 IP 有「省/市/运营商」级精度（如「广东省 · 深圳市 · 阿里云」）。
 * 为保证「登录主流程绝不被地理库拖垮」，模块惰性加载（动态 import）+ 全程 try/catch 降级：
 *   - 数据缺失 / 加载失败 / 查询异常 → 返回 null，登录日志仅缺 address 字段。
 *
 * 仅处理公网 IP；内网 / 回环 / 保留地址直接返回 null（无地理位置意义）。
 */

type Ip2RegionInstance = {
  search(ipaddr: string): { country: string; province: string; city: string; isp: string } | null;
};

let ip2regionInstance: Ip2RegionInstance | null | undefined;

async function loadIp2region(): Promise<Ip2RegionInstance | null> {
  if (ip2regionInstance !== undefined) return ip2regionInstance;
  try {
    const mod = await import('ip2region');
    const IP2Region = (mod.default ?? mod) as new () => Ip2RegionInstance;
    ip2regionInstance = new IP2Region();
  } catch {
    ip2regionInstance = null;
  }
  return ip2regionInstance;
}

/** 内网 / 回环 / 保留地址判定（无地理位置意义，跳过反查）。 */
function isNonPublicIp(ip: string): boolean {
  const v = ip.trim().toLowerCase();
  if (!v || v === 'unknown' || v === '0.0.0.0' || v === '::') return true;
  if (v === 'localhost' || v === '127.0.0.1' || v === '::1') return true;
  if (v.startsWith('10.') || v.startsWith('192.168.') || v.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(v)) return true;
  if (v.startsWith('fe80:') || v.startsWith('fc') || v.startsWith('fd')) return true;
  return false;
}

/**
 * 反查 IP 的来源地址（异步，惰性加载）。
 * 返回格式如「中国 · 广东省 · 深圳市 · 阿里云」，失败 / 内网返回 null。
 */
export async function lookupAddress(ip: string | null | undefined): Promise<string | null> {
  if (!ip || isNonPublicIp(ip)) return null;
  const q = await loadIp2region();
  if (!q) return null;
  try {
    const r = q.search(ip);
    if (!r) return null;
    const parts = [r.country, r.province, r.city, r.isp].filter(
      (p): p is string => !!p && p !== '0',
    );
    const deduped = Array.from(new Set(parts));
    return deduped.length > 0 ? deduped.join(' · ') : null;
  } catch {
    return null;
  }
}
