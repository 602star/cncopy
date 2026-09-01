/**
 * 广告投放的纯规则匹配(设备 / 页面 / 加权轮播)。
 * 均为纯函数,便于单测;不依赖 DB。
 */

/**
 * 设备类型判定:移动端关键词命中即 mobile,否则 desktop。
 * 不追求覆盖全部 UA,仅满足 device_rule 的粗粒度分流需求。
 */
export function classifyDevice(userAgent: string): 'mobile' | 'desktop' {
  return /mobi|android|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(userAgent)
    ? 'mobile'
    : 'desktop';
}

/**
 * device_rule 匹配:逗号分隔,取值 all/mobile/desktop(大小写不敏感)。
 * 空/未配置 = 不限。例如 `mobile`、`mobile,desktop`、`all`。
 */
export function matchesDeviceRule(rule: string | null | undefined, userAgent: string): boolean {
  const r = (rule ?? '').trim().toLowerCase();
  if (!r) return true;
  const device = classifyDevice(userAgent);
  const allowed = r
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes('all') || allowed.includes(device);
}

/** 将路径 glob(`*` 为通配符)编译为全匹配正则。 */
function globToRegExp(pattern: string): RegExp {
  let re = '';
  for (const ch of pattern) {
    if (ch === '*') re += '.*';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/**
 * page_rule 匹配:逗号分隔的路径 glob。`*` 匹配任意串。
 * - 空/未配置 = 不限;
 * - `/download` 精确匹配;/releases/* 前缀通配。
 * 有规则但无路径上下文时保守返回 false(避免把限定广告投到错误页面)。
 */
export function matchesPageRule(rule: string | null | undefined, path?: string): boolean {
  const r = (rule ?? '').trim();
  if (!r) return true;
  const p = (path ?? '').trim();
  if (!p) return false;
  return r
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((pattern) => globToRegExp(pattern).test(p));
}

/**
 * 按 weight 加权随机抽取一项(权重取整、下限 1)。
 * 顺序稳定:同权重时落在靠前者概率更高,但整体分布服从权重比例。
 */
export function pickWeighted<T>(
  items: T[],
  weightOf: (item: T) => number,
  random: () => number = Math.random,
): T {
  if (items.length === 0) throw new Error('pickWeighted: empty items');
  const weights = items.map((it) => Math.max(1, Math.floor(weightOf(it)) || 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]!;
    if (r < 0) return items[i]!;
  }
  return items[items.length - 1]!;
}
