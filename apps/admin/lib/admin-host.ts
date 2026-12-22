import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SETTINGS_KEYS } from '@cncopy/db';
import { normalizeHostname } from '@cncopy/shared';
import { getBoolSetting, getSetting } from '@/lib/settings';

/**
 * 后台 Host 访问控制（可选，新部署默认关闭）。
 *
 * 在后台「系统设置 → 登录安全」开启 Host 白名单后，仅允许以下 Host 访问后台：
 *  - 本机地址：localhost / 127.0.0.1 / [::1]（始终允许，便于本地调试与健康检查）。
 *  - 后台设置项 `auth.admin_host_allowlist`（逗号/空白分隔）。
 *  - 环境变量 `ADMIN_HOST`（兼容已有部署配置）。
 *
 * 未开启开关时放行所有 Host，方便新部署直接通过 IP 或任意域名初始化。
 */

const DEV_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** 解析逗号或空白分隔的 Host 列表并规范化（去端口、小写）。 */
export function parseHostList(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(/[\s,]+/)
    .map((s) => normalizeHostname(s))
    .filter(Boolean);
}

/** 合并本机地址、后台配置列表与环境变量，构造规范化白名单集合。 */
export function buildAdminHostAllowlist(
  configuredHosts?: string | null,
  envHosts: string | undefined = process.env.ADMIN_HOST,
): Set<string> {
  const allow = new Set<string>();
  for (const h of DEV_HOSTS) allow.add(normalizeHostname(h));
  for (const h of parseHostList(configuredHosts)) allow.add(h);
  for (const h of parseHostList(envHosts)) allow.add(h);
  allow.delete('');
  return allow;
}

/** 查询后台是否已开启 Host 白名单校验（新部署默认 false）。 */
export async function isAdminHostAllowlistEnabled(): Promise<boolean> {
  return getBoolSetting(SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST_ENABLED);
}

/** 计算当前生效的后台 Host 白名单集合。 */
export async function adminHostAllowlist(): Promise<Set<string>> {
  const configured = await getSetting(SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST);
  return buildAdminHostAllowlist(configured);
}

/** 判断某个 Host 是否允许访问后台（未启用白名单时一律放行）。 */
export async function isAllowedAdminHost(rawHost: string | null | undefined): Promise<boolean> {
  if (!(await isAdminHostAllowlistEnabled())) return true;
  const normalized = normalizeHostname(rawHost);
  if (!normalized) return false;
  return (await adminHostAllowlist()).has(normalized);
}

/** 服务端组件守卫：白名单开启且 Host 不在白名单中时返回 404。 */
export async function requireAdminHost(): Promise<void> {
  const h = await headers();
  if (!(await isAllowedAdminHost(h.get('host')))) notFound();
}
