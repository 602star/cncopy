/**
 * 登录来源地址反查（轻量无常驻依赖）：
 *
 * 1. 优先读取前置 Cloudflare / 反向代理注入的地理请求头（零内存、零外部包）：
 *    - `cf-ipcountry` / `cf-region` / `cf-ipcity`
 *    - `x-geo-country` / `x-geo-city`
 * 2. 若未命中代理头且宿主可选安装了 `ip2region`，则惰性动态加载查询，
 *    并在空闲 5 分钟后自动释放实例，避免 ~11MB 离线库长期常驻内存。
 * 3. 内网 / 回环 / 保留地址直接返回 null。
 */

type Ip2RegionInstance = {
  search(ipaddr: string): { country: string; province: string; city: string; isp: string } | null;
};

const IDLE_RELEASE_MS = 5 * 60 * 1000;
let ip2regionInstance: Ip2RegionInstance | null | undefined;
let ip2regionReleaseTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRelease(): void {
  if (ip2regionReleaseTimer) clearTimeout(ip2regionReleaseTimer);
  ip2regionReleaseTimer = setTimeout(() => {
    ip2regionInstance = undefined;
    ip2regionReleaseTimer = null;
  }, IDLE_RELEASE_MS);
  ip2regionReleaseTimer.unref?.();
}

async function loadOptionalIp2region(): Promise<Ip2RegionInstance | null> {
  if (ip2regionInstance !== undefined) {
    if (ip2regionInstance) scheduleRelease();
    return ip2regionInstance;
  }
  try {
    // 间接拼接模块名，避免打包器将其作为硬依赖静态追踪进 standalone（省 ~12MB）。
    const pkg = 'ip2' + 'region';
    const mod = (await import(/* webpackIgnore: true */ pkg)) as {
      default?: new () => Ip2RegionInstance;
    };
    const IP2Region = (mod.default ?? mod) as new () => Ip2RegionInstance;
    ip2regionInstance = new IP2Region();
    scheduleRelease();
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

function lookupFromHeaders(headers?: Headers | null): string | null {
  if (!headers) return null;
  const country = (headers.get('cf-ipcountry') ?? headers.get('x-geo-country') ?? '').trim();
  if (!country || country === 'XX' || country === 'T1') return null;
  const region = (headers.get('cf-region') ?? headers.get('x-geo-region') ?? '').trim();
  const city = (headers.get('cf-ipcity') ?? headers.get('x-geo-city') ?? '').trim();
  const parts = [country, region, city].filter((p) => p.length > 0 && p !== '0');
  const deduped = Array.from(new Set(parts));
  return deduped.length > 0 ? deduped.join(' · ') : null;
}

/**
 * 反查 IP 的来源地址（异步，代理头优先 + 可选 ip2region 惰性回退）。
 * 失败或内网 IP 返回 null。
 */
export async function lookupAddress(
  ip: string | null | undefined,
  headers?: Headers | null,
): Promise<string | null> {
  if (!ip || isNonPublicIp(ip)) return null;

  const fromHeader = lookupFromHeaders(headers);
  if (fromHeader) return fromHeader;

  const q = await loadOptionalIp2region();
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
