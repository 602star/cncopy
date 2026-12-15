import {
  and,
  sql,
  initialPublication,
  assetDistributions,
  DEFAULT_SETTINGS,
  eq,
  inArray,
  isNotNull,
  projects,
  releaseAssets,
  releases,
  SETTINGS_KEYS,
  settings,
} from '@cncopy/db';
import type { Db } from '@cncopy/db';
import { isDownloadableAsset } from '@cncopy/shared/asset-classifier';
import { submitProjectReleases } from '@cncopy/seo-submit';
import { computeReleaseStatus, planSync } from './plan';
import { listReleases } from './github';

type ProjectRow = typeof projects.$inferSelect;

export type SyncProjectResult =
  | {
      kind: 'ok';
      releases: number;
      /** 实际 insert/update 的次数（release + asset + distribution）；为 0 表示 ETag 变了但无实质变化。 */
      writes: number;
      removed: number;
      suspectedRemoved: number;
      durationMs: number;
    }
  | { kind: 'not_modified'; durationMs: number }
  | { kind: 'error'; message: string; durationMs: number };

function resolveToken(p: ProjectRow): string | null {
  if (p.github_visibility !== 'PUBLIC' || p.source_auth_mode !== 'NONE') {
    return process.env.GITHUB_TOKEN_PRIVATE ?? process.env.GITHUB_TOKEN_PUBLIC ?? null;
  }
  return process.env.GITHUB_TOKEN_PUBLIC ?? null;
}

/** 读取自动同步间隔（小时 → 毫秒），缺省/非法回退 24h。 */
async function readSyncIntervalMs(db: Db): Promise<number> {
  const rows = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SETTINGS_KEYS.SYNC_INTERVAL_HOURS))
    .limit(1);
  const raw = rows[0]?.value ?? DEFAULT_SETTINGS[SETTINGS_KEYS.SYNC_INTERVAL_HOURS];
  const n = Number(raw);
  const hours = Number.isFinite(n) && n > 0 ? n : 24;
  return hours * 60 * 60 * 1000;
}

function nextSyncAt(intervalMs: number): Date {
  return new Date(Date.now() + intervalMs);
}

function backoff(consecutiveFailures: number): Date {
  const baseMs = 5 * 60 * 1000;
  const capMs = 60 * 60 * 1000;
  const ms = Math.min(baseMs * 2 ** Math.min(consecutiveFailures, 6), capMs);
  return new Date(Date.now() + ms);
}

/** published_at 按秒比较，避免 SQLite timestamp 秒精度导致的毫秒抖动误判。 */
function publishedSec(d: Date | null): number | null {
  if (!d) return null;
  return Math.floor(d.getTime() / 1000);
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
    return { kind: 'error', message: 'project missing github_owner/github_repo', durationMs: 0 };
  }

  const startedAt = Date.now();

  try {
    const outcome = await listReleases({
      owner: project.github_owner,
      repo: project.github_repo,
      token: resolveToken(project),
      etag: project.github_etag,
      lastModified: project.github_last_modified,
    });

    if (outcome.kind === 'not_modified') {
      const intervalMs = await readSyncIntervalMs(db);
      await db
        .update(projects)
        .set({
          last_sync_at: new Date(),
          next_sync_at: nextSyncAt(intervalMs),
          sync_status: 'ok',
          consecutive_failures: 0,
          last_error: null,
        })
        .where(eq(projects.id, project.id));
      return { kind: 'not_modified', durationMs: Date.now() - startedAt };
    }

    // 一次查出全部现有 release / asset / GITHUB distribution，内存 diff，只写变化项。
    const existingReleases = await db
      .select({
        id: releases.id,
        github_release_id: releases.github_release_id,
        tag: releases.tag,
        name: releases.name,
        body: releases.body,
        published_at: releases.published_at,
        prerelease: releases.prerelease,
        draft: releases.draft,
        status: releases.status,
        upstream_missing: releases.upstream_missing,
      })
      .from(releases)
      .where(and(eq(releases.project_id, project.id), isNotNull(releases.github_release_id)));

    const existingAssets = await db
      .select({
        id: releaseAssets.id,
        github_asset_id: releaseAssets.github_asset_id,
        release_id: releaseAssets.release_id,
        name: releaseAssets.name,
        size: releaseAssets.size,
        content_type: releaseAssets.content_type,
        digest: releaseAssets.digest,
        browser_download_url: releaseAssets.browser_download_url,
      })
      .from(releaseAssets)
      .where(eq(releaseAssets.project_id, project.id));

    // GITHUB distribution 挂在 asset 上（project_id 为 null），按该项目现有 asset_id 集合精确查询。
    const existingAssetIds = existingAssets.map((a) => a.id);
    const existingDists =
      existingAssetIds.length > 0
        ? await db
            .select({
              id: assetDistributions.id,
              asset_id: assetDistributions.asset_id,
              url: assetDistributions.url,
              status: assetDistributions.status,
            })
            .from(assetDistributions)
            .where(
              and(
                inArray(assetDistributions.asset_id, existingAssetIds),
                eq(assetDistributions.type, 'GITHUB'),
              ),
            )
        : [];

    const releaseByGithubId = new Map<number, (typeof existingReleases)[number]>();
    for (const r of existingReleases) {
      if (r.github_release_id != null) releaseByGithubId.set(r.github_release_id, r);
    }
    const assetByGithubAssetId = new Map<number, (typeof existingAssets)[number]>();
    for (const a of existingAssets) {
      if (a.github_asset_id != null) assetByGithubAssetId.set(a.github_asset_id, a);
    }
    const distByAssetId = new Map<number, (typeof existingDists)[number]>();
    for (const d of existingDists) {
      if (d.asset_id != null) distByAssetId.set(d.asset_id, d);
    }

    // 只同步稳定版:draft 与 prerelease(rc/beta)不参与同步,也不参与 removal 状态机,
    // 避免「过滤 rc 后把历史预发布版本误标 REMOVED」。
    const stableReleases = outcome.releases.filter((r) => !r.prerelease && !r.draft);
    const stableExisting = existingReleases
      .filter((r) => !r.prerelease)
      .map((r) => ({ github_release_id: r.github_release_id, status: r.status }));

    const plan = planSync(stableExisting, stableReleases);

    let writes = 0;
    const incoming = new Set(stableReleases.map((r) => r.github_release_id));
    // 本地归档或待审不覆盖，但上游缺失期间不允许定时发布。
    for (const row of existingReleases) {
      if (
        row.prerelease ||
        row.github_release_id === null ||
        incoming.has(row.github_release_id) ||
        row.upstream_missing
      )
        continue;
      db.update(releases).set({ upstream_missing: true }).where(eq(releases.id, row.id)).run();
    }
    const initial = initialPublication(db, project.id);
    // 上游删除并重建同名 tag 时，新的 GitHub ID 也需尊重本地归档。
    const archivedTags = new Set(
      db
        .select({ tag: releases.tag })
        .from(releases)
        .where(and(eq(releases.project_id, project.id), eq(releases.status, 'ARCHIVED')))
        .all()
        .map((row) => row.tag),
    );

    // 1) upsert releases + assets + GITHUB distribution（内存 diff，只写变化项）。
    for (const r of stableReleases) {
      const status = computeReleaseStatus(r);
      const existingRelease = releaseByGithubId.get(r.github_release_id);

      let releaseId: number | undefined;
      if (!existingRelease) {
        const inserted = await db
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
            ...(archivedTags.has(r.tag) ? { status: 'ARCHIVED' as const } : initial),
          })
          .returning({ id: releases.id });
        releaseId = inserted[0]?.id;
        writes++;
      } else {
        releaseId = existingRelease.id;
        const changed =
          existingRelease.tag !== r.tag ||
          existingRelease.name !== r.name ||
          existingRelease.body !== r.body ||
          publishedSec(existingRelease.published_at) !== publishedSec(r.published_at) ||
          existingRelease.prerelease !== r.prerelease ||
          existingRelease.draft !== r.draft ||
          existingRelease.upstream_missing ||
          (!['ARCHIVED', 'DRAFT'].includes(existingRelease.status) &&
            existingRelease.status !== status);
        if (changed) {
          await db
            .update(releases)
            .set({
              tag: r.tag,
              name: r.name,
              body: r.body,
              published_at: r.published_at,
              prerelease: r.prerelease,
              draft: r.draft,
              upstream_missing: false,
              status: sql`case when ${releases.status} in ('ARCHIVED','DRAFT') then ${releases.status} else ${status} end`,
              updated_at: new Date(),
            })
            .where(eq(releases.id, existingRelease.id));
          writes++;
        }
      }
      if (!releaseId) continue;

      for (const a of r.assets) {
        // 过滤非下载资产(部署配置/说明/校验文件),避免混入下载列表。
        if (!isDownloadableAsset(a.name)) continue;

        const existingAsset = assetByGithubAssetId.get(a.github_asset_id);
        let assetId: number | undefined;
        if (!existingAsset) {
          const inserted = await db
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
            .returning({ id: releaseAssets.id });
          assetId = inserted[0]?.id;
          writes++;
        } else {
          assetId = existingAsset.id;
          // 上游没有提供摘要时，保留网关为同一个文件回填的 SHA256。
          const sameFile =
            existingAsset.release_id === releaseId &&
            existingAsset.name === a.name &&
            existingAsset.size === a.size &&
            existingAsset.browser_download_url === a.browser_download_url;
          const digest = a.digest ?? (sameFile ? existingAsset.digest : null);
          const changed =
            !sameFile ||
            existingAsset.content_type !== a.content_type ||
            existingAsset.digest !== digest;
          if (changed) {
            await db
              .update(releaseAssets)
              .set({
                release_id: releaseId,
                name: a.name,
                size: a.size,
                content_type: a.content_type,
                digest,
                browser_download_url: a.browser_download_url,
                updated_at: new Date(),
              })
              .where(eq(releaseAssets.id, existingAsset.id));
            writes++;
          }
        }
        if (!assetId) continue;

        // GITHUB distribution：内存 map 匹配，只写缺失/变化项（消除原有 N+1）。
        const dist = distByAssetId.get(assetId);
        if (!dist) {
          await db.insert(assetDistributions).values({
            asset_id: assetId,
            type: 'GITHUB',
            provider: 'NONE',
            url: a.browser_download_url,
            status: 'READY',
            sort_order: 0,
          });
          writes++;
        } else if (dist.url !== a.browser_download_url || dist.status !== 'READY') {
          await db
            .update(assetDistributions)
            .set({ url: a.browser_download_url, status: 'READY', updated_at: new Date() })
            .where(eq(assetDistributions.id, dist.id));
          writes++;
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
        .where(
          and(
            eq(releases.project_id, project.id),
            eq(releases.status, 'ACTIVE'),
            inArray(releases.github_release_id, plan.suspectIds),
          ),
        );
    }
    if (plan.removeIds.length > 0) {
      await db
        .update(releases)
        .set({ status: 'REMOVED', updated_at: new Date() })
        .where(
          and(
            eq(releases.project_id, project.id),
            eq(releases.status, 'SUSPECTED_REMOVED'),
            inArray(releases.github_release_id, plan.removeIds),
          ),
        );
    }

    // 3) 更新 sync state。
    const intervalMs = await readSyncIntervalMs(db);
    await db
      .update(projects)
      .set({
        last_sync_at: new Date(),
        next_sync_at: nextSyncAt(intervalMs),
        sync_status: 'ok',
        consecutive_failures: 0,
        last_error: null,
        github_etag: outcome.etag,
        github_last_modified: outcome.lastModified,
      })
      .where(eq(projects.id, project.id));

    // 4) 有新增/更新写入时，best-effort 推送最新 Release URL 到 IndexNow（未配 INDEXNOW_KEY 时静默跳过）。
    if (writes > 0) {
      try {
        await submitProjectReleases(db, project.id);
      } catch {
        // best-effort：SEO 推送失败不影响主同步结果
      }
    }

    return {
      kind: 'ok',
      releases: stableReleases.length,
      writes,
      removed: plan.removeIds.length,
      suspectedRemoved: plan.suspectIds.length,
      durationMs: Date.now() - startedAt,
    };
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
    return { kind: 'error', message, durationMs: Date.now() - startedAt };
  }
}
