/**
 * 站点解析的权威实现(ResolvedSite 由 DB 组装)。
 *
 * web / admin / github-sync / seo-submit 等消费者统一从此包获取站点解析,
 * 不再各自复制「slug 回退 / Host→site / ALIAS 301」逻辑。
 *
 * 依赖注入 `getDb`,便于单测注入 in-memory SQLite。
 */
import { eq, projects, siteHosts, sites, sql, type Db } from '@cncopy/db';
import {
  contentSlug,
  normalizeHostname,
  resolveHost,
  type HostRecord,
  type ProjectVisibility,
  type SiteRecord,
  type SiteStatus,
} from '@cncopy/shared';
import type { ResolvedSite } from '@cncopy/site-config';

export type SiteResolution =
  | { kind: 'primary'; site: ResolvedSite }
  | { kind: 'alias'; site: ResolvedSite; redirectTo: string }
  | { kind: 'download'; site: ResolvedSite }
  | { kind: 'unknown' }
  | { kind: 'disabled' }
  | { kind: 'system' };

/** 按站点 id 解析的结果:ResolvedSite + 内容目录键(已清洗)。 */
export interface ResolvedSiteById {
  site: ResolvedSite;
  slug: string;
}

export interface SiteResolverOptions {
  /** Drizzle 实例工厂(惰性调用,便于注入测试内存库)。 */
  getDb: () => Db;
  /** 平台级 Host(admin/analytics),不做租户解析。传原始 hostname,内部归一化。 */
  systemHostnames?: string[];
  /** 连接所见的外部提交版本，正负缓存都按读取开始时的版本保存。 */
  revision?: () => number;
  ttlMs?: number;
  negativeTtlMs?: number;
  maxCacheEntries?: number;
}

interface CacheEntry {
  revision?: number;
  expiresAt: number;
  value: SiteResolution;
}

/** site + project 联查的列选择(resolveSiteByHost 与 resolveSiteById 共用)。 */
function siteSelection() {
  return {
    id: sites.id,
    domain: sites.domain,
    download_domain: sites.download_domain,
    slug: sites.slug,
    project_id: sites.project_id,
    name_zh: sites.name_zh,
    brand_name: sites.brand_name,
    locale: sites.locale,
    logo_url: sites.logo_url,
    announcement: sites.announcement,
    theme_json: sites.theme_json,
    seo_json: sites.seo_json,
    analytics_json: sites.analytics_json,
    status: sites.status,
    project_key: projects.key,
    project_name: projects.name,
    github_visibility: projects.github_visibility,
    license_name: projects.license_name,
    official_url: projects.official_url,
    docs_url: projects.docs_url,
    github_owner: projects.github_owner,
    github_repo: projects.github_repo,
  };
}

interface ResolvedRow {
  id: number;
  domain: string;
  download_domain: string | null;
  slug: string | null;
  project_id: number;
  name_zh: string | null;
  brand_name: string | null;
  locale: string;
  logo_url: string | null;
  announcement: ResolvedSite['announcement'];
  theme_json: Record<string, unknown>;
  seo_json: Record<string, unknown>;
  analytics_json: Record<string, unknown>;
  status: SiteStatus;
  project_key: string;
  project_name: string;
  github_visibility: ProjectVisibility;
  license_name: string | null;
  official_url: string | null;
  docs_url: string | null;
  github_owner: string | null;
  github_repo: string | null;
}

function toResolvedSite(r: ResolvedRow): ResolvedSite {
  return {
    id: r.id,
    projectId: r.project_id,
    // 与既有 web site-resolver 语义一致:路由 slug 不做文件系统清洗。
    slug: r.slug ?? r.project_key,
    projectKey: r.project_key,
    projectName: r.project_name,
    domain: r.domain,
    downloadDomain: r.download_domain,
    nameZh: r.name_zh,
    brandName: r.brand_name,
    locale: r.locale,
    logoUrl: r.logo_url,
    githubVisibility: r.github_visibility,
    licenseName: r.license_name,
    officialUrl: r.official_url,
    docsUrl: r.docs_url,
    githubOwner: r.github_owner,
    githubRepo: r.github_repo,
    announcement: r.announcement,
    theme: r.theme_json,
    seo: r.seo_json,
    analytics: r.analytics_json,
  };
}

export function createSiteResolver(opts: SiteResolverOptions) {
  const getDb = opts.getDb;
  const systemHosts = new Set(
    (opts.systemHostnames ?? []).map(normalizeHostname).filter(Boolean),
  );
  const ttlMs = opts.ttlMs ?? 15_000;
  const negativeTtlMs = opts.negativeTtlMs ?? 15_000;
  const maxCacheEntries = opts.maxCacheEntries ?? 10_000;

  const cache = new Map<string, CacheEntry>();

  /** 有界缓存:超上限时先清理过期条目,仍超限则淘汰最旧(JS Map 按插入序)。 */
  function cacheSet(key: string, value: SiteResolution, ttl: number, revision?: number): void {
    const now = Date.now();
    if (cache.size >= maxCacheEntries) {
      for (const [k, v] of cache) {
        if (v.expiresAt <= now) cache.delete(k);
      }
      if (cache.size >= maxCacheEntries) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
    }
    cache.set(key, { expiresAt: now + ttl, value, revision });
  }

  function hostSelection() {
    return {
      hostname: siteHosts.hostname,
      host_type: siteHosts.host_type,
      site_id: siteHosts.site_id,
      enabled: siteHosts.enabled,
      is_canonical: siteHosts.is_canonical,
    };
  }

  async function resolveSiteByHost(rawHost: string | null | undefined): Promise<SiteResolution> {
    const normalized = normalizeHostname(rawHost);
    if (!normalized) return { kind: 'unknown' };
    if (systemHosts.has(normalized)) return { kind: 'system' };

    const revision = opts.revision?.();
    const hit = cache.get(normalized);
    if (hit && hit.revision === revision && hit.expiresAt > Date.now()) return hit.value;

    const db = getDb();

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
      cacheSet(normalized, { kind: 'unknown' }, negativeTtlMs, revision);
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
      .select(siteSelection())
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
      richMap.set(siteId, toResolvedSite(r));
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

    cacheSet(normalized, value, ttlMs, revision);
    return value;
  }

  async function resolveSiteById(siteId: number): Promise<ResolvedSiteById | null> {
    const db = getDb();
    const rows = await db
      .select(siteSelection())
      .from(sites)
      .innerJoin(projects, eq(sites.project_id, projects.id))
      .where(eq(sites.id, siteId))
      .limit(1);

    const r = rows[0];
    if (!r) return null;
    return {
      site: toResolvedSite(r),
      slug: contentSlug(r.slug, r.project_key),
    };
  }

  function invalidateHost(host?: string): void {
    if (!host) {
      cache.clear();
      return;
    }
    const normalized = normalizeHostname(host);
    if (normalized) cache.delete(normalized);
  }

  return { resolveSiteByHost, resolveSiteById, invalidateHost, getCacheSize: () => cache.size };
}
