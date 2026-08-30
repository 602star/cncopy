/**
 * Host → site_id 解析的纯逻辑(依据 AI_DEVELOPMENT_SPEC.md §3.2、
 * V1_IMPLEMENTATION_PLAN.md §17.4 / §17.7)。
 *
 * 关键不变量:
 * - 未知 Host 绝不 fallback 到默认站点。
 * - Host 解析只看 hostname,天然按站点隔离。
 * - ALIAS 默认 301 到 canonical PRIMARY。
 * - DOWNLOAD Host 仍解析到所属 site(由调用方决定行为)。
 */

import type { HostType } from './enums';

export interface HostRecord {
  hostname: string;
  host_type: HostType;
  site_id: number;
  enabled: boolean;
  is_canonical: boolean;
}

export interface SiteRecord {
  id: number;
  domain: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'DISABLED';
}

export type HostResolution =
  | { kind: 'primary'; site: SiteRecord; host: HostRecord }
  | { kind: 'alias'; site: SiteRecord; host: HostRecord; redirectTo: string }
  | { kind: 'download'; site: SiteRecord; host: HostRecord }
  | { kind: 'unknown' }
  | { kind: 'disabled' };

/**
 * 规范化 Host:转小写、去掉端口、去掉末尾点。
 * 例如 "Project-A.CN:3000." -> "project-a.cn"。
 */
export function normalizeHostname(host: string | null | undefined): string {
  if (!host) return '';
  let h = host.trim().toLowerCase();

  // 去掉端口(仅当冒号后是纯数字)。
  const colon = h.lastIndexOf(':');
  if (colon > 0) {
    const portPart = h.slice(colon + 1);
    if (/^\d+$/.test(portPart)) {
      h = h.slice(0, colon);
    }
  }

  // 去掉末尾点。
  while (h.endsWith('.')) {
    h = h.slice(0, -1);
  }
  return h;
}

export function resolveHost(
  rawHost: string | null | undefined,
  hosts: HostRecord[],
  sites: SiteRecord[],
): HostResolution {
  const normalized = normalizeHostname(rawHost);
  if (!normalized) return { kind: 'unknown' };

  const host = hosts.find((h) => h.hostname.toLowerCase() === normalized);
  if (!host) return { kind: 'unknown' };
  if (!host.enabled) return { kind: 'disabled' };

  const site = sites.find((s) => s.id === host.site_id);
  if (!site) return { kind: 'unknown' };
  if (site.status !== 'ACTIVE') return { kind: 'disabled' };

  switch (host.host_type) {
    case 'PRIMARY':
      return { kind: 'primary', site, host };
    case 'DOWNLOAD':
      return { kind: 'download', site, host };
    case 'ALIAS': {
      const primary = hosts.find(
        (h) =>
          h.site_id === site.id &&
          h.host_type === 'PRIMARY' &&
          h.is_canonical &&
          h.enabled,
      );
      const redirectTo = primary?.hostname.toLowerCase() ?? site.domain ?? normalized;
      return { kind: 'alias', site, host, redirectTo };
    }
    default:
      return { kind: 'unknown' };
  }
}
