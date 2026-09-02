import { and, assetDistributions, eq, inArray, isNotNull, projects, releaseAssets, releases } from '@cncopy/db';
import type { Db } from '@cncopy/db';
import { isDownloadableAsset } from '@cncopy/shared/asset-classifier';
import { computeReleaseStatus, planSync } from './plan';
import { listReleases } from './github';

type ProjectRow = typeof projects.$inferSelect;

export type SyncProjectResult =
  | { kind: 'ok'; releases: number }
  | { kind: 'not_modified' }
  | { kind: 'error'; message: string };

function resolveToken(p: ProjectRow): string | null {
  if (p.github_visibility !== 'PUBLIC' || p.source_auth_mode !== 'NONE') {
    return process.env.GITHUB_TOKEN_PRIVATE ?? process.env.GITHUB_TOKEN_PUBLIC ?? null;
  }
  return process.env.GITHUB_TOKEN_PUBLIC ?? null;
}

function nextSyncAt(fastRecheck: boolean): Date {
  const ms = fastRecheck ? 5 * 60 * 1000 : 15 * 60 * 1000;
  return new Date(Date.now() + ms);
}

function backoff(consecutiveFailures: number): Date {
  const baseMs = 5 * 60 * 1000;
  const capMs = 60 * 60 * 1000;
  const ms = Math.min(baseMs * 2 ** Math.min(consecutiveFailures, 6), capMs);
  return new Date(Date.now() + ms);
}

async function ensureGithubDistribution(db: Db, assetId: number, url: string): Promise<void> {
  const existing = await db
    .select({ id: assetDistributions.id })
    .from(assetDistributions)
    .where(and(eq(assetDistributions.asset_id, assetId), eq(assetDistributions.type, 'GITHUB')))
    .limit(1);

  if (existing[0]) {
    await db
      .update(assetDistributions)
      .set({ url, status: 'READY', updated_at: new Date() })
      .where(eq(assetDistributions.id, existing[0].id));
  } else {
    await db.insert(assetDistributions).values({
      asset_id: assetId,
      type: 'GITHUB',
      provider: 'NONE',
      url,
      status: 'READY',
      sort_order: 0,
    });
  }
}

/**
 * 项目级网盘占位(§9 网盘人工分发工作流):同步到 release 后,若该项目尚无任何
 * PAN 渠道,自动生成一条「待上传」占位,提醒管理员上传网盘并录入链接。
 * 不阻塞发布;管理员在后台填入 share_url/提取码后转为 READY。
 */
async function ensurePanPlaceholder(db: Db, projectId: number): Promise<void> {
  const existing = await db
    .select({ id: assetDistributions.id })
    .from(assetDistributions)
    .where(and(eq(assetDistributions.project_id, projectId), eq(assetDistributions.type, 'PAN')))
    .limit(1);
  if (existing[0]) return;

  await db.insert(assetDistributions).values({
    project_id: projectId,
    type: 'PAN',
    provider: 'NONE',
    url: null,
    access_code: null,
    status: 'PENDING',
    sort_order: 0,
  });
}

export async function syncProject(db: Db, project: ProjectRow): Promise<SyncProjectResult> {
  if (!project.github_owner || !project.github_repo) {
    return { kind: 'error', message: 'project missing github_owner/github_repo' };
  }

  try {
    const outcome = await listReleases({
      owner: project.github_owner,
      repo: project.github_repo,
      token: resolveToken(project),
      etag: project.github_etag,
      lastModified: project.github_last_modified,
    });

    if (outcome.kind === 'not_modified') {
      await db
        .update(projects)
        .set({ last_sync_at: new Date(), sync_status: 'ok', consecutive_failures: 0, last_error: null })
        .where(eq(projects.id, project.id));
      return { kind: 'not_modified' };
    }

    const existing = await db
      .select({
        github_release_id: releases.github_release_id,
        status: releases.status,
        prerelease: releases.prerelease,
      })
      .from(releases)
      .where(
        and(
          eq(releases.project_id, project.id),
          isNotNull(releases.github_release_id),
        ),
      );

    // 只同步稳定版:draft 与 prerelease(rc/beta)不参与同步,也不参与 removal 状态机,
    // 避免「过滤 rc 后把历史预发布版本误标 REMOVED」。
    const stableReleases = outcome.releases.filter((r) => !r.prerelease && !r.draft);
    const stableExisting = existing.filter((r) => !r.prerelease);

    const plan = planSync(stableExisting, stableReleases);
    let hadRemoval = false;

    // 1) upsert releases(含 assets 元数据与 GITHUB distribution)。
    for (const r of stableReleases) {
      const status = computeReleaseStatus(r);
      const releaseRows = await db
        .insert(releases)
        .values({
          project_id: project.id,
          github_release_id: r.github_release_id,
          tag: r.tag,
          name: r.name,
          body: r.body,
          published_at: r.published_at,
          prerelease: r.prerelease,
          draft: r.draft,
          status,
        })
        .onConflictDoUpdate({
          target: [releases.project_id, releases.github_release_id],
          set: {
            tag: r.tag,
            name: r.name,
            body: r.body,
            published_at: r.published_at,
            prerelease: r.prerelease,
            draft: r.draft,
            status,
            updated_at: new Date(),
          },
        })
        .returning({ id: releases.id });
      const releaseId = releaseRows[0]?.id;
      if (!releaseId) continue;

      for (const a of r.assets) {
        // 过滤非下载资产(部署配置/说明/校验文件),避免混入下载列表。
        if (!isDownloadableAsset(a.name)) continue;
        const assetRows = await db
          .insert(releaseAssets)
          .values({
            release_id: releaseId,
            project_id: project.id,
            github_asset_id: a.github_asset_id,
            name: a.name,
            size: a.size,
            content_type: a.content_type,
            digest: a.digest,
            browser_download_url: a.browser_download_url,
          })
          .onConflictDoUpdate({
            target: [releaseAssets.project_id, releaseAssets.github_asset_id],
            set: {
              release_id: releaseId,
              name: a.name,
              size: a.size,
              content_type: a.content_type,
              digest: a.digest,
              browser_download_url: a.browser_download_url,
              updated_at: new Date(),
            },
          })
          .returning({ id: releaseAssets.id });
        const assetId = assetRows[0]?.id;
        if (assetId) {
          await ensureGithubDistribution(db, assetId, a.browser_download_url);
        }
      }
    }

    // 1.5) 项目级网盘占位:同步到 release 后确保存在「待上传」占位(幂等)。
    if (stableReleases.length > 0) {
      await ensurePanPlaceholder(db, project.id);
    }

    // 2) removal 状态机:一次缺失 → SUSPECTED_REMOVED;再缺失 → REMOVED。
    if (plan.suspectIds.length > 0) {
      await db
        .update(releases)
        .set({ status: 'SUSPECTED_REMOVED', updated_at: new Date() })
        .where(and(eq(releases.project_id, project.id), inArray(releases.github_release_id, plan.suspectIds)));
      hadRemoval = true;
    }
    if (plan.removeIds.length > 0) {
      await db
        .update(releases)
        .set({ status: 'REMOVED', updated_at: new Date() })
        .where(and(eq(releases.project_id, project.id), inArray(releases.github_release_id, plan.removeIds)));
    }

    // 3) 更新 sync state。
    await db
      .update(projects)
      .set({
        last_sync_at: new Date(),
        next_sync_at: nextSyncAt(hadRemoval),
        sync_status: 'ok',
        consecutive_failures: 0,
        last_error: null,
        github_etag: outcome.etag,
        github_last_modified: outcome.lastModified,
      })
      .where(eq(projects.id, project.id));

    return { kind: 'ok', releases: stableReleases.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(projects)
      .set({
        last_sync_at: new Date(),
        next_sync_at: backoff(project.consecutive_failures),
        sync_status: 'error',
        consecutive_failures: project.consecutive_failures + 1,
        last_error: message,
      })
      .where(eq(projects.id, project.id));
    return { kind: 'error', message };
  }
}
