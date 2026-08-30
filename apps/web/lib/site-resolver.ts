import { createDb, eq, projects, siteHosts, sites, sql } from '@cncopy/db';
import {
  normalizeHostname,
  resolveHost,
  type HostRecord,
  type ProjectVisibility,
  type SiteRecord,
} from '@cncopy/shared';
import type { ResolvedSite } from '@cncopy/site-config';
import { getPool } from './db';

const TTL_MS = 15_000;
const NEGATIVE_TTL_MS = 15_000;
const CACHE_MAX_ENTRIES = 10_000;

export type SiteResolution =
  | { kind: 'primary'; site: ResolvedSite }
  | { kind: 'alias'; site: ResolvedSite; redirectTo: string }
  | { kind: 'download'; site: ResolvedSite }
  | { kind: 'unknown' }
  | { kind: 'disabled' }
  | { kind: 'system' };

interface CacheEntry {
  expiresAt: number;
  value: SiteResolution;
}

const cache = new Map<string, CacheEntry>();

/** 有界缓存:超上限时先清理过期条目,仍超限则淘汰最旧(JS Map 按插入序)。 */
function cacheSet(key: string, value: SiteResolution, ttlMs: number): void {
  const now = Date.now();
  if (cache.size >= CACHE_MAX_ENTRIES) {
    for (const [k, v] of cache) {
      if (v.expiresAt <= now) cache.delete(k);
    }
    if (cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  cache.set(key, { expiresAt: now + ttlMs, value });
}

/** 平台级 Host(admin/analytics)不被当作租户解析。 */
let _systemHostnamesCache: Set<string> | null = null;
let _systemHostnamesRaw = '';
function systemHostnames(): Set<string> {
  // 环境变量在进程生命周期内不变,模块级缓存避免每次请求重建 Set。
  const raw = `${process.env.ADMIN_HOST ?? ''}|${process.env.ANALYTICS_HOST ?? ''}`;
  if (_systemHostnamesCache && _systemHostnamesRaw === raw) return _systemHostnamesCache;
  const parts = [process.env.ADMIN_HOST, process.env.ANALYTICS_HOST].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  _systemHostnamesCache = new Set(parts.map(normalizeHostname).filter(Boolean));
  _systemHostnamesRaw = raw;
  return _systemHostnamesCache;
}

/** 命中 host 行的列选择(唯一索引查询与兜底查询共用)。 */
function hostSelection() {
  return {
    hostname: siteHosts.hostname,
    host_type: siteHosts.host_type,
    site_id: siteHosts.site_id,
    enabled: siteHosts.enabled,
    is_canonical: siteHosts.is_canonical,
  };
}

export async function resolveSiteByHost(
  rawHost: string | null | undefined,
): Promise<SiteResolution> {
  const normalized = normalizeHostname(rawHost);
  if (!normalized) return { kind: 'unknown' };
  if (systemHostnames().has(normalized)) return { kind: 'system' };

  const hit = cache.get(normalized);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const db = createDb(getPool());

  // 1. 精确命中(唯一索引 site_hosts_hostname_idx),避免全表三表联查。
  const exact = await db
    .select(hostSelection())
    .from(siteHosts)
    .where(eq(siteHosts.hostname, normalized))
    .limit(1);

  // 2. 兜底:兼容历史混合大小写 hostname(函数比较不走索引,仅精确未命中时触发)。
  const matchedHost =
    exact[0] ??
    (
      await db
        .select(hostSelection())
        .from(siteHosts)
        .where(sql`lower(${siteHosts.hostname}) = ${normalized}`)
        .limit(1)
    )[0];

  if (!matchedHost) {
    cacheSet(normalized, { kind: 'unknown' }, NEGATIVE_TTL_MS);
    return { kind: 'unknown' };
  }

  const siteId = matchedHost.site_id;

  // 3. 该站点全部 host(每站通常 2-4 条),用于 ALIAS → canonical PRIMARY 301 解析。
  const hostRows = await db
    .select(hostSelection())
    .from(siteHosts)
    .where(eq(siteHosts.site_id, siteId));

  // 4. site + project 单行(主键查询)。
  const siteRows = await db
    .select({
      domain: sites.domain,
      download_domain: sites.download_domain,
      slug: sites.slug,
      project_id: sites.project_id,
      name_zh: sites.name_zh,
      brand_name: sites.brand_name,
      locale: sites.locale,
      theme_json: sites.theme_json,
      seo_json: sites.seo_json,
      analytics_json: sites.analytics_json,
      status: sites.status,
      project_key: projects.key,
      project_name: projects.name,
      github_visibility: projects.github_visibility,
    })
    .from(sites)
    .innerJoin(projects, eq(sites.project_id, projects.id))
    .where(eq(sites.id, siteId))
    .limit(1);

  const hosts: HostRecord[] = hostRows.map((r) => ({
    hostname: r.hostname,
    host_type: r.host_type,
    site_id: r.site_id,
    enabled: r.enabled,
    is_canonical: r.is_canonical,
  }));

  const siteList: SiteRecord[] = [];
  const richMap = new Map<number, ResolvedSite>();
  for (const r of siteRows) {
    siteList.push({ id: siteId, domain: r.domain, status: r.status });
    richMap.set(siteId, {
      id: siteId,
      projectId: r.project_id,
      slug: r.slug ?? r.project_key,
      projectKey: r.project_key,
      projectName: r.project_name,
      domain: r.domain,
      downloadDomain: r.download_domain,
      nameZh: r.name_zh,
      brandName: r.brand_name,
      locale: r.locale,
      githubVisibility: r.github_visibility,
      theme: r.theme_json,
      seo: r.seo_json,
      analytics: r.analytics_json,
    });
  }

  const resolution = resolveHost(normalized, hosts, siteList);

  let value: SiteResolution;
  switch (resolution.kind) {
    case 'primary': {
      const site = richMap.get(resolution.site.id);
      value = site ? { kind: 'primary', site } : { kind: 'unknown' };
      break;
    }
    case 'alias': {
      const site = richMap.get(resolution.site.id);
      value = site
        ? { kind: 'alias', site, redirectTo: resolution.redirectTo }
        : { kind: 'unknown' };
      break;
    }
    case 'download': {
      const site = richMap.get(resolution.site.id);
      value = site ? { kind: 'download', site } : { kind: 'unknown' };
      break;
    }
    case 'disabled':
      value = { kind: 'disabled' };
      break;
    default:
      value = { kind: 'unknown' };
  }

  cacheSet(normalized, value, TTL_MS);
  return value;
}
