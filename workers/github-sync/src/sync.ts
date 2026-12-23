import {
  and,
  sql,
  initialPublication,
  projectPolicy,
  publicationRules,
  reconcilePublication,
  syncClocks,
  panUploads,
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
import { classifyAsset, isSafeHttpUrl } from '@cncopy/shared';
import { isDownloadableAsset } from '@cncopy/shared/asset-classifier';

import { computeReleaseStatus, planSync } from './plan';
import { createHash } from 'node:crypto';
import { listReleases, RateLimited } from './github';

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

function readPublicGithubToken(db: Db): string | null {
  try {
    const row = db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, SETTINGS_KEYS.SYNC_GITHUB_TOKEN_PUBLIC))
      .get();
    const fromDb = (row?.value ?? '').trim();
    if (fromDb) return fromDb;
  } catch {
    // fallback to env
  }
  const fromEnv = (process.env.GITHUB_TOKEN_PUBLIC ?? '').trim();
  return fromEnv || null;
}

function resolveToken(db: Db, p: ProjectRow): string | null {
  const pub = readPublicGithubToken(db);
  if (p.github_visibility !== 'PUBLIC' || p.source_auth_mode !== 'NONE') {
    return process.env.GITHUB_TOKEN_PRIVATE ?? pub;
  }
  return pub;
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

function nextSyncAt(intervalMs: number, projectId: number): Date {
  // 同一批入库的项目分散在间隔末尾的 5% 内，最长错开 30 分钟。
  const spread = Math.min(1800000, intervalMs * 0.05);
  return new Date(Date.now() + intervalMs - spread * ((projectId * 0.61803398875) % 1));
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

function clock(db: Db, key: string) {
  return db.select().from(syncClocks).where(eq(syncClocks.key, key)).get()?.until ?? 0;
}
function setClock(db: Db, key: string, until: number) {
  db.insert(syncClocks)
    .values({ key, until })
    .onConflictDoUpdate({ target: syncClocks.key, set: { until: sql`max(until,${until})` } })
    .run();
}
function budgetKey(db: Db, p: ProjectRow) {
  return (
    'rate:' +
    createHash('sha256')
      .update(resolveToken(db, p) || 'public')
      .digest('hex')
  );
}
export function credentialPaused(db: Db, p: ProjectRow) {
  return clock(db, budgetKey(db, p)) > Date.now();
}
export async function syncProject(
  db: Db,
  project: ProjectRow,
  owns = () => true,
): Promise<SyncProjectResult> {
  if (!project.github_owner || !project.github_repo) {
    return { kind: 'error', message: 'project missing github_owner/github_repo', durationMs: 0 };
  }

  const startedAt = Date.now();

  try {
    const policy = db
      .select()
      .from(projectPolicy)
      .where(eq(projectPolicy.project_id, project.id))
      .get();
    const factor = policy?.tier === 'priority' ? 0.5 : policy?.tier === 'low' ? 3 : 1;
    const key = 'full:' + project.id;
    const force =
      policy?.history_pending ||
      clock(db, key) <= Date.now() ||
      !!db
        .select({ id: releases.id })
        .from(releases)
        .where(and(eq(releases.project_id, project.id), eq(releases.status, 'SUSPECTED_REMOVED')))
        .get();
    const outcome = await listReleases({
      owner: project.github_owner,
      repo: project.github_repo,
      token: resolveToken(db, project),
      etag: force ? null : project.github_etag,
      lastModified: force ? null : project.github_last_modified,
    });

    if (!owns()) throw new Error('sync lease expired');
    if (outcome.kind === 'not_modified') {
      const intervalMs = (await readSyncIntervalMs(db)) * factor;
      await db
        .update(projects)
        .set({
          last_sync_at: new Date(),
          next_sync_at: nextSyncAt(intervalMs, project.id),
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
        awaiting_assets: releases.awaiting_assets,
      })
      .from(releases)
      .where(and(eq(releases.project_id, project.id), isNotNull(releases.github_release_id)));

    const existingAssets = await db
      .select({
        id: releaseAssets.id,
        withdrawn: releaseAssets.withdrawn,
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

    const existingDists = db
      .select({
        id: assetDistributions.id,
        asset_id: assetDistributions.asset_id,
        url: assetDistributions.url,
        status: assetDistributions.status,
      })
      .from(assetDistributions)
      .innerJoin(releaseAssets, eq(releaseAssets.id, assetDistributions.asset_id))
      .where(and(eq(releaseAssets.project_id, project.id), eq(assetDistributions.type, 'GITHUB')))
      .all();
    const byRelease = new Map<number, typeof existingAssets>();
    for (const a of existingAssets) {
      if (!byRelease.has(a.release_id)) byRelease.set(a.release_id, []);
      byRelease.get(a.release_id)!.push(a);
    }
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
    let selection = stableReleases;
    let remaining = false;
    let boundary = policy?.history_before;
    let headId: number | undefined;
    if (policy?.history_pending) {
      const required =
        db.select().from(publicationRules).where(eq(publicationRules.project_id, project.id)).get()
          ?.platforms ?? [];
      const sorted = [...stableReleases].sort(
        (a, b) =>
          Number(b.published_at) - Number(a.published_at) ||
          b.github_release_id - a.github_release_id,
      );
      const first =
        sorted.find((r) => {
          const files = r.assets.filter(
            (a) =>
              a.size > 0 && isDownloadableAsset(a.name) && isSafeHttpUrl(a.browser_download_url),
          );
          return (
            files.length &&
            required.every((platform) =>
              files.some((a) => classifyAsset(a.name).platform === platform),
            )
          );
        }) ?? sorted[0];
      headId = first?.github_release_id;
      if (!boundary && first) {
        boundary = publishedSec(first.published_at) ?? 1;
        db.update(projectPolicy)
          .set({ history_before: boundary })
          .where(eq(projectPolicy.project_id, project.id))
          .run();
      }
      const unseen = sorted.filter((r) => !releaseByGithubId.has(r.github_release_id));
      const chunk = policy.history_before
        ? unseen.slice(0, 20)
        : [...new Set([sorted[0], first].filter((r) => !!r))];
      // 所有缺失判断始终基于完整清单。最后一轮重新核对前几轮已经写入的包。
      remaining = unseen.some((r) => !chunk.includes(r));
      selection = remaining ? chunk : sorted;
    }
    for (const r of selection) {
      // 同秒发布的历史条目后写入会因本地 ID 较大而抢占首选版本。
      const tiedHistory =
        !!policy?.history_pending &&
        !!boundary &&
        headId !== undefined &&
        publishedSec(r.published_at) === boundary &&
        r.github_release_id < headId;
      const historical =
        !!policy?.history_pending && !!boundary && (publishedSec(r.published_at) ?? 0) < boundary;
      const before = writes;
      db.transaction(
        (tx) => {
          if (!owns()) throw new Error('sync lease expired');
          const status = computeReleaseStatus(r);
          const existingRelease = releaseByGithubId.get(r.github_release_id);

          let releaseId: number | undefined;
          if (!existingRelease) {
            const inserted = tx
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
                ...(archivedTags.has(r.tag) ||
                tiedHistory ||
                (historical && initial.status !== 'ACTIVE')
                  ? { status: 'ARCHIVED' as const }
                  : {
                      status: 'DRAFT' as const,
                      scheduled_at: initial.scheduled_at,
                      awaiting_assets: initial.status === 'ACTIVE',
                    }),
              })
              .returning({ id: releases.id })
              .all();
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
              tx.update(releases)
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
                .where(eq(releases.id, existingRelease.id))
                .run();
              writes++;
            }
          }
          if (!releaseId) throw new Error('missing release id');
          const beforeAssets = writes;
          const seen = new Set<number>();

          for (const a of r.assets) {
            // 过滤非下载资产(部署配置/说明/校验文件),避免混入下载列表。
            if (
              !isDownloadableAsset(a.name) ||
              a.size <= 0 ||
              !isSafeHttpUrl(a.browser_download_url)
            )
              continue;
            seen.add(a.github_asset_id);

            const existingAsset = assetByGithubAssetId.get(a.github_asset_id);
            let assetId: number | undefined;
            if (!existingAsset) {
              const inserted = tx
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
                .returning({ id: releaseAssets.id })
                .all();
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
                existingAsset.withdrawn ||
                !sameFile ||
                existingAsset.content_type !== a.content_type ||
                existingAsset.digest !== digest;
              if (changed) {
                tx.update(releaseAssets)
                  .set({
                    withdrawn: false,
                    release_id: releaseId,
                    name: a.name,
                    size: a.size,
                    content_type: a.content_type,
                    digest,
                    browser_download_url: a.browser_download_url,
                    updated_at: new Date(),
                  })
                  .where(eq(releaseAssets.id, existingAsset.id))
                  .run();
                writes++;
              }
            }
            if (!assetId) continue;

            // GITHUB distribution：内存 map 匹配，只写缺失/变化项（消除原有 N+1）。
            const dist = distByAssetId.get(assetId);
            if (!dist) {
              tx.insert(assetDistributions)
                .values({
                  asset_id: assetId,
                  type: 'GITHUB',
                  provider: 'NONE',
                  url: a.browser_download_url,
                  status: 'READY',
                  sort_order: 0,
                })
                .run();
              writes++;
            } else if (
              dist.status !== 'DISABLED' &&
              (dist.url !== a.browser_download_url || dist.status !== 'READY')
            ) {
              tx.update(assetDistributions)
                .set({ url: a.browser_download_url, status: 'READY', updated_at: new Date() })
                .where(eq(assetDistributions.id, dist.id))
                .run();
              writes++;
            }
          }

          for (const old of byRelease.get(releaseId) ?? []) {
            if (old.github_asset_id === null || old.withdrawn || seen.has(old.github_asset_id))
              continue;
            tx.update(releaseAssets)
              .set({ withdrawn: true, updated_at: new Date() })
              .where(eq(releaseAssets.id, old.id))
              .run();
            tx.update(assetDistributions)
              .set({ status: 'INVALID', updated_at: new Date() })
              .where(
                and(
                  eq(assetDistributions.asset_id, old.id),
                  eq(assetDistributions.type, 'GITHUB'),
                  eq(assetDistributions.status, 'READY'),
                ),
              )
              .run();
            writes++;
          }
          if (writes !== beforeAssets && existingRelease) {
            tx.delete(panUploads).where(eq(panUploads.release_id, releaseId)).run();
          }
          if (force || writes !== before || existingRelease?.awaiting_assets)
            reconcilePublication(tx, releaseId);
        },
        { behavior: 'immediate' },
      );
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

    if (policy?.history_pending && !remaining)
      db.update(projectPolicy)
        .set({ history_pending: false })
        .where(eq(projectPolicy.project_id, project.id))
        .run();
    // 3) 更新 sync state。
    const intervalMs = (await readSyncIntervalMs(db)) * factor;
    await db
      .update(projects)
      .set({
        last_sync_at: new Date(),
        next_sync_at: remaining ? new Date(Date.now() + 60000) : nextSyncAt(intervalMs, project.id),
        sync_status: 'ok',
        consecutive_failures: 0,
        last_error: null,
        github_etag: outcome.etag,
        github_last_modified: outcome.lastModified,
      })
      .where(eq(projects.id, project.id));

    setClock(db, key, Date.now() + 7 * 86400000);
    return {
      kind: 'ok',
      releases: stableReleases.length,
      writes,
      removed: plan.removeIds.length,
      suspectedRemoved: plan.suspectIds.length,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    if (!owns())
      return { kind: 'error', message: 'sync lease expired', durationMs: Date.now() - startedAt };
    if (err instanceof RateLimited) setClock(db, budgetKey(db, project), err.until);
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(projects)
      .set({
        last_sync_at: new Date(),
        next_sync_at:
          err instanceof RateLimited ? new Date(err.until) : backoff(project.consecutive_failures),
        sync_status: 'error',
        consecutive_failures: project.consecutive_failures + 1,
        last_error: message,
      })
      .where(eq(projects.id, project.id));
    return { kind: 'error', message, durationMs: Date.now() - startedAt };
  }
}
