import { cache } from 'react';
import { attachDistributions } from './distributions';
import {
  assetDistributions,
  sql,
  and,
  asc,
  createDb,
  desc,
  eq,
  inArray,
  isNull,
  releaseAssets,
  releases,
} from '@cncopy/db';
import { classifyAsset, isPortableAsset, isDownloadableAsset, ReleaseStatus } from '@cncopy/shared';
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
