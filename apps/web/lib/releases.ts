import { cache } from 'react';
import { attachDistributions } from './distributions';
import {
  assetDistributions,
  sql,
  and,
  asc,
  count,
  createDb,
  desc,
  eq,
  inArray,
  isNull,
  or,
  releaseAssets,
  releases,
} from '@cncopy/db';
import { classifyAsset, isPortableAsset, isDownloadableAsset, ReleaseStatus } from '@cncopy/shared';
import { inferOperatingSystems } from './structured-data';
import {
  getDemoReleaseByTag,
  isDemoProjectId,
  listDemoAssetNames,
  listDemoReleaseDownloads,
  listDemoReleases,
} from './demo-site';
import { getPool } from './db';

/**
 * 公开站点的 Release 读取(依据 V1_IMPLEMENTATION_PLAN.md §19.3)。
 *
 * 只读 M3 已同步的 Release/Asset 元数据;公开站仅展示 ACTIVE / PRERELEASE,
 * 不展示 DRAFT / REMOVED / ARCHIVED / SUSPECTED_REMOVED。
 */

export interface ReleaseListItem {
  id: number;
  tag: string;
  name: string | null;
  body?: string | null;
  issueNote?: string | null;
  publishedAt: Date | null;
  prerelease: boolean;
}

function visibleReleases(projectId: number) {
  return and(
    eq(releases.project_id, projectId),
    eq(releases.draft, false),
    inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
  );
}

export const listPublicReleases = cache(
  async (
    projectId: number,
    mode: 'summary' | 'latest' | 'changelog' = 'summary',
  ): Promise<ReleaseListItem[]> => {
    if (isDemoProjectId(projectId)) return listDemoReleases(mode);
    const query = createDb(getPool())
      .select({
        id: releases.id,
        tag: releases.tag,
        issueNote: releases.issue_note,
        name: releases.name,
        ...(mode === 'changelog' ? { body: releases.body } : {}),
        publishedAt: releases.published_at,
        prerelease: releases.prerelease,
      })
      .from(releases)
      .where(visibleReleases(projectId))
      .orderBy(desc(releases.published_at), desc(releases.id));
    return mode === 'latest' ? query.limit(1) : query;
  },
);

/** 结构化数据只需要文件名，保留所有公开版本覆盖的平台。 */
export const listPublicAssetNames = cache(async (projectId: number) => {
  if (isDemoProjectId(projectId)) return listDemoAssetNames();
  const rows = await createDb(getPool())
    .select({ name: releaseAssets.name })
    .from(releaseAssets)
    .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
    .where(
      and(
        visibleReleases(projectId),
        eq(releaseAssets.withdrawn, false),
        eq(releaseAssets.project_id, projectId),
      ),
    );
  return rows.map((row) => row.name);
});

const OS_CACHE_TTL_MS = 60_000;
const OS_CACHE_MAX_ENTRIES = 500;
const ALL_KNOWN_OS_COUNT = 5; // Windows, macOS, Android, iOS, Linux
const osCache = new Map<number, { value: string[]; expiresAt: number }>();

export function clearOperatingSystemsCache(projectId?: number): void {
  if (projectId === undefined) osCache.clear();
  else osCache.delete(projectId);
}

/**
 * 进程级短 TTL 缓存各项目支持的操作系统列表（用于 JSON-LD operatingSystem）：
 * 避免每次页面请求都全量扫描该项目的全部公开资产文件名。
 * 未命中时按迭代器顺序流式推断，若已覆盖全部 5 类系统则提前终止。
 */
export const getPublicOperatingSystems = cache(async (projectId: number): Promise<string[]> => {
  if (isDemoProjectId(projectId)) return inferOperatingSystems(listDemoAssetNames());
  const now = Date.now();
  const cached = osCache.get(projectId);
  if (cached && cached.expiresAt > now) return cached.value;

  const query = createDb(getPool())
    .select({ name: releaseAssets.name })
    .from(releaseAssets)
    .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
    .where(
      and(
        visibleReleases(projectId),
        eq(releaseAssets.withdrawn, false),
        eq(releaseAssets.project_id, projectId),
      ),
    )
    .toSQL();

  const found = new Set<string>();
  const rows = getPool()
    .prepare<unknown[], { name: string }>(query.sql)
    .iterate(...query.params);
  for (const row of rows) {
    for (const os of inferOperatingSystems([row.name])) found.add(os);
    if (found.size >= ALL_KNOWN_OS_COUNT) break;
  }
  const value = [...found].sort();
  if (osCache.size >= OS_CACHE_MAX_ENTRIES) {
    const oldestKey = osCache.keys().next().value;
    if (oldestKey !== undefined) osCache.delete(oldestKey);
  }
  osCache.set(projectId, { value, expiresAt: now + OS_CACHE_TTL_MS });
  return value;
});

/**
 * 更新日志服务端分页查询（仅返回摘要字段，不加载大体积 body 正文）。
 */
export const listPublicReleasesPage = cache(
  async (
    projectId: number,
    opts: { page?: number; pageSize?: number; query?: string } = {},
  ): Promise<{
    items: ReleaseListItem[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }> => {
    const pageSize = Math.max(1, Math.min(50, Math.floor(opts.pageSize ?? 10)));
    const q = (opts.query ?? '').trim();

    if (isDemoProjectId(projectId)) {
      const all = listDemoReleases('summary');
      const lower = q.toLowerCase();
      const filtered = lower
        ? all.filter((r) => `${r.name ?? ''} ${r.tag}`.toLowerCase().includes(lower))
        : all;
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.max(1, Math.min(totalPages, Math.floor(opts.page ?? 1)));
      const items = filtered.slice((page - 1) * pageSize, page * pageSize);
      return { items, total, page, pageSize, totalPages };
    }

    const db = createDb(getPool());
    const searchCond = q
      ? or(
          sql`lower(${releases.tag}) like ${`%${q.toLowerCase()}%`}`,
          sql`lower(coalesce(${releases.name}, '')) like ${`%${q.toLowerCase()}%`}`,
        )
      : undefined;
    const whereClause = and(visibleReleases(projectId), searchCond);

    const [totalRow] = await db
      .select({ total: count() })
      .from(releases)
      .where(whereClause);
    const total = Number(totalRow?.total) || 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Math.floor(opts.page ?? 1)));

    const items =
      total > 0
        ? await db
            .select({
              id: releases.id,
              tag: releases.tag,
              issueNote: releases.issue_note,
              name: releases.name,
              publishedAt: releases.published_at,
              prerelease: releases.prerelease,
            })
            .from(releases)
            .where(whereClause)
            .orderBy(desc(releases.published_at), desc(releases.id))
            .limit(pageSize)
            .offset((page - 1) * pageSize)
        : [];

    return { items, total, page, pageSize, totalPages };
  },
);

/**
 * 按需获取跨版本升级对比区间内的版本正文（最多返回 50 个版本）。
 */
export async function listPublicReleaseRangeBodies(
  projectId: number,
  fromTag: string,
  toTag: string,
): Promise<ReleaseListItem[]> {
  const summary = await listPublicReleases(projectId, 'summary');
  if (summary.length === 0) return [];
  const fromIdx = summary.findIndex((r) => r.tag === fromTag);
  const toIdx = summary.findIndex((r) => r.tag === toTag);
  if (fromIdx === -1 || toIdx === -1) return [];

  const start = Math.min(fromIdx, toIdx);
  const end = Math.max(fromIdx, toIdx);
  const slice = start === end ? [summary[start]!] : summary.slice(start, end);
  const limited = slice.slice(0, 50);

  if (isDemoProjectId(projectId)) {
    const withBody = listDemoReleases('changelog');
    const bodyMap = new Map(withBody.map((r) => [r.id, r.body ?? null]));
    return limited.map((r) => ({ ...r, body: bodyMap.get(r.id) ?? null }));
  }

  const ids = limited.map((r) => r.id);
  if (ids.length === 0) return [];
  const rows = await createDb(getPool())
    .select({ id: releases.id, body: releases.body })
    .from(releases)
    .where(and(visibleReleases(projectId), inArray(releases.id, ids)));
  const bodyMap = new Map(rows.map((r) => [r.id, r.body ?? null]));
  return limited.map((r) => ({ ...r, body: bodyMap.get(r.id) ?? null }));
}

export const listReleaseDownloads = cache(async (projectId: number, releaseId: number) => {
  if (isDemoProjectId(projectId)) return listDemoReleaseDownloads(releaseId);
  return createDb(getPool())
    .select({
      id: releaseAssets.id,
      release_id: releaseAssets.release_id,
      name: releaseAssets.name,
      size: releaseAssets.size,
      content_type: releaseAssets.content_type,
      digest: releaseAssets.digest,
    })
    .from(releaseAssets)
    .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
    .where(
      and(
        visibleReleases(projectId),
        eq(releaseAssets.withdrawn, false),
        eq(releaseAssets.project_id, projectId),
        eq(releaseAssets.release_id, releaseId),
      ),
    )
    .orderBy(asc(releaseAssets.name));
});

export const getPublicReleaseByTag = cache(
  async (
    projectId: number,
    tag: string,
  ): Promise<{
    release: typeof releases.$inferSelect;
    assets: Array<typeof releaseAssets.$inferSelect>;
  } | null> => {
    if (isDemoProjectId(projectId)) return getDemoReleaseByTag(tag);
    const db = createDb(getPool());
    const found = await db
      .select()
      .from(releases)
      .where(and(visibleReleases(projectId), eq(releases.tag, tag)))
      .limit(1);

    const release = found[0];
    if (!release) return null;

    const assets = await db
      .select()
      .from(releaseAssets)
      .where(and(eq(releaseAssets.withdrawn, false), eq(releaseAssets.release_id, release.id)))
      .orderBy(asc(releaseAssets.name));

    return { release, assets };
  },
);

export function fileChannel(rules: Rules) {
  return sql`exists (select 1 from ${assetDistributions} d
    where d.asset_id=${releaseAssets.id} and d.status in ('READY','AUTH_REQUIRED')
      and ((${Number(rules.direct)}=1 and d.type in ('GITHUB','UPLOAD'))
        or (${Number(rules.github)}=1 and d.type='GITHUB')))`;
}

// 只在旧链接失效或筛选没有命中时查询，避免向浏览器传送其他版本的文件列表。
export function matchingStableTag(
  projectId: number,
  rules: { direct: boolean; github: boolean },
  platform = 'all',
  arch = 'all',
  exclude?: string,
) {
  if (!rules.direct && !rules.github) return null;
  const query = createDb(getPool())
    .select({ tag: releases.tag, name: releaseAssets.name, size: releaseAssets.size })
    .from(releases)
    .innerJoin(releaseAssets, eq(releaseAssets.release_id, releases.id))
    .where(
      and(
        visibleReleases(projectId),
        eq(releases.prerelease, false),
        eq(releaseAssets.project_id, projectId),
        eq(releaseAssets.withdrawn, false),
        fileChannel(rules),
        isNull(releases.issue_note),
      ),
    )
    .orderBy(desc(releases.published_at), desc(releases.id))
    .toSQL();
  const candidates = getPool()
    .prepare<unknown[], { tag: string; name: string; size: number }>(query.sql)
    .iterate(...query.params);
  for (const file of candidates) {
    if (file.tag === exclude || !file.size || !isDownloadableAsset(file.name)) continue;
    if (platform === 'all' && arch === 'all') return file.tag;
    if (isPortableAsset(file.name)) continue;
    const c = classifyAsset(file.name);
    if ((platform === 'all' || c.platform === platform) && (arch === 'all' || c.arch === arch))
      return file.tag;
  }
  return null;
}

type Rules = { direct: boolean; github: boolean };
export async function availableFiles(projectId: number, releaseId: number, rules: Rules) {
  const files = await attachDistributions(await listReleaseDownloads(projectId, releaseId));
  return files.filter(
    (file) =>
      file.size > 0 &&
      isDownloadableAsset(file.name) &&
      file.distributions.some(
        (d) =>
          ['READY', 'AUTH_REQUIRED'].includes(d.status) &&
          ((d.type === 'GITHUB' && (rules.github || rules.direct)) ||
            (d.type === 'UPLOAD' && rules.direct)),
      ),
  );
}

export async function chooseDownload(
  projectId: number,
  rows: ReleaseListItem[],
  tag?: string,
  rules: Rules = { direct: true, github: true },
) {
  const preferred = rows.find((r) => !r.prerelease) ?? rows[0];
  const explicit = rows.find((r) => r.tag === tag);
  if (tag && !explicit) return { unavailable: true, selected: undefined, files: [] };
  const requested = explicit ?? preferred;
  const files = requested ? await availableFiles(projectId, requested.id, rules) : [];
  const missing = !files.length;
  if (!requested || (!missing && !requested.issueNote)) return { selected: requested, files };
  const replacement = matchingStableTag(projectId, rules, 'all', 'all', requested.tag);
  const alternative = rows.find((r) => r.tag === replacement);
  const fallback = missing && !explicit && !requested.issueNote && alternative;
  return {
    selected: fallback || requested,
    files: fallback ? await availableFiles(projectId, fallback.id, rules) : files,
    missing,
    requested,
    alternative,
  };
}
