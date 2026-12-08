import { cache } from 'react';
import { and, asc, createDb, desc, eq, inArray, releaseAssets, releases } from '@cncopy/db';
import { ReleaseStatus } from '@cncopy/shared';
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
  publishedAt: Date | null;
  prerelease: boolean;
}

export const listPublicReleases = cache(async (projectId: number): Promise<ReleaseListItem[]> => {
  const db = createDb(getPool());
  return db
    .select({
      id: releases.id,
      tag: releases.tag,
      name: releases.name,
      body: releases.body,
      publishedAt: releases.published_at,
      prerelease: releases.prerelease,
    })
    .from(releases)
    .where(
      and(
        eq(releases.project_id, projectId),
        eq(releases.draft, false),
        inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
      ),
    )
    .orderBy(desc(releases.published_at), desc(releases.id));
});

/**
 * 批量读取某项目下全部公开版本（ACTIVE / PRERELEASE）的资产，一次联查返回。
 * 供下载页组装 assetsByTag，避免对每个 release 逐个 N+1 查询。
 */
export interface ProjectAssetRow {
  tag: string;
  assetId: number;
  name: string;
  size: number;
  content_type: string | null;
  digest: string | null;
}

export const listPublicAssetsByProject = cache(async (projectId: number): Promise<ProjectAssetRow[]> => {
  const db = createDb(getPool());
  return db
    .select({
      tag: releases.tag,
      assetId: releaseAssets.id,
      name: releaseAssets.name,
      size: releaseAssets.size,
      content_type: releaseAssets.content_type,
      digest: releaseAssets.digest,
    })
    .from(releaseAssets)
    .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
    .where(
      and(
        eq(releases.project_id, projectId),
        eq(releases.draft, false),
        inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
      ),
    )
    .orderBy(asc(releaseAssets.name));
});

export const getPublicReleaseByTag = cache(async (
  projectId: number,
  tag: string,
): Promise<{ release: typeof releases.$inferSelect; assets: Array<typeof releaseAssets.$inferSelect> } | null> => {
  const db = createDb(getPool());
  const found = await db
    .select()
    .from(releases)
    .where(
      and(
        eq(releases.project_id, projectId),
        eq(releases.tag, tag),
        eq(releases.draft, false),
        inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
      ),
    )
    .limit(1);

  const release = found[0];
  if (!release) return null;

  const assets = await db
    .select()
    .from(releaseAssets)
    .where(eq(releaseAssets.release_id, release.id))
    .orderBy(asc(releaseAssets.name));

  return { release, assets };
});
