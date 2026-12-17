import { cache } from 'react';
import { and, asc, createDb, desc, eq, inArray, releaseAssets, releases } from '@cncopy/db';
import { isDownloadableAsset, ReleaseStatus } from '@cncopy/shared';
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
  const rows = await createDb(getPool())
    .select({ name: releaseAssets.name })
    .from(releaseAssets)
    .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
    .where(and(visibleReleases(projectId), eq(releaseAssets.withdrawn, false), eq(releaseAssets.project_id, projectId)));
  return rows.map((row) => row.name);
});

export const listReleaseDownloads = cache(async (projectId: number, releaseId: number) => {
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
        eq(releaseAssets.withdrawn, false), eq(releaseAssets.project_id, projectId),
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
      .where(and(eq(releaseAssets.withdrawn,false),eq(releaseAssets.release_id, release.id)))
      .orderBy(asc(releaseAssets.name));

    return { release, assets };
  },
);

export async function chooseDownload(projectId: number, rows: ReleaseListItem[], tag?: string) {
  const preferred = rows.find((r) => !r.prerelease) ?? rows[0];
  const explicit = rows.find((r) => r.tag === tag);
  const requested = explicit ?? preferred;
  const files = requested ? await listReleaseDownloads(projectId, requested.id) : [];
  const missing = !files.some((a) => a.size > 0 && isDownloadableAsset(a.name));
  if (!requested || (!missing && !requested.issueNote)) return { selected: requested, files };
  const packages = await createDb(getPool())
    .select({ id: releaseAssets.release_id, name: releaseAssets.name, size: releaseAssets.size })
    .from(releaseAssets)
    .innerJoin(releases, eq(releases.id, releaseAssets.release_id))
    .where(
      and(
        visibleReleases(projectId),
        eq(releaseAssets.withdrawn, false), eq(releaseAssets.project_id, projectId),
        eq(releases.prerelease, false),
      ),
    );
  const usable = new Set(
    packages.filter((a) => a.size > 0 && isDownloadableAsset(a.name)).map((a) => a.id),
  );
  const alternative = rows.find(
    (r) => !r.prerelease && !r.issueNote && r.id !== requested.id && usable.has(r.id),
  );
  const fallback = missing && !explicit && !requested.issueNote && alternative;
  return {
    selected: fallback || requested,
    files: fallback ? await listReleaseDownloads(projectId, fallback.id) : files,
    missing,
    requested,
    alternative,
  };
}
