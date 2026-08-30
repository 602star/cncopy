import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { normalizeHostname } from '@cncopy/shared';

/**
 * 后台 Host 访问控制（防止「多域名下任意域名都能访问 /login」）。
 *
 * 允许的 Host 白名单由两部分组成：
 *  - 本机开发域名：localhost / 127.0.0.1 / [::1]（始终允许，便于本地 dev 与健康检查）。
 *  - ADMIN_HOST（生产部署时注入后台内部域名，如 admin.example.cn）。
 *
 * 未配置 ADMIN_HOST 时「fail-closed」：仅本机可访问；
 * 生产环境务必在部署时注入 ADMIN_HOST。
 */

function envList(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const DEV_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** 计算允许访问后台的 Host 集合（已规范化、去端口、小写）。 */
export function adminHostAllowlist(): Set<string> {
  const allow = new Set<string>();
  for (const h of DEV_HOSTS) allow.add(normalizeHostname(h));
  for (const h of envList('ADMIN_HOST')) allow.add(normalizeHostname(h));
  allow.delete('');
  return allow;
}

/** 判断某个 Host 是否允许访问后台。 */
export function isAllowedAdminHost(rawHost: string | null | undefined): boolean {
  const normalized = normalizeHostname(rawHost);
  if (!normalized) return false;
  return adminHostAllowlist().has(normalized);
}

/** 服务端组件守卫：Host 不在白名单则 404。 */
export async function requireAdminHost(): Promise<void> {
  const h = await headers();
  if (!isAllowedAdminHost(h.get('host'))) notFound();
}
