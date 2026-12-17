import {
  classifyAsset,
  isDownloadableAsset,
  isSafeHttpUrl,
  parseLocalUrl,
  findRepoRoot,
} from '@cncopy/shared';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { inArray, and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { Db } from './client';
import {
  publicationRules,
  releases,
  auditLogs,
  releaseAssets as assets,
  assetDistributions as channels,
  projects,
  sites,
  siteRules,
} from './schema';
export function initialPublication(db: Db, project: number, now = new Date()) {
  const rule = db
    .select()
    .from(publicationRules)
    .where(eq(publicationRules.project_id, project))
    .get();
  const mode = rule?.mode ?? 'auto';
  return {
    status: mode === 'auto' ? ('ACTIVE' as const) : ('DRAFT' as const),
    scheduled_at: mode === 'delay' ? new Date(+now + rule!.hours * 3600000) : null,
  };
}

// 仅确认文件和配置就绪，网络探测在事务外独立执行。
export function releaseReady(db: Db, project: number, id: number) {
  const required =
    db.select().from(publicationRules).where(eq(publicationRules.project_id, project)).get()
      ?.platforms ?? [];
  const files = db
    .select({
      name: assets.name,
      size: assets.size,
      url: assets.browser_download_url,
      type: channels.type,
    })
    .from(assets)
    .innerJoin(channels, eq(channels.asset_id, assets.id))
    .where(
      and(
        eq(assets.project_id, project),
        eq(assets.release_id, id),
        eq(assets.withdrawn, false),
        inArray(channels.status, ['READY', 'AUTH_REQUIRED']),
      ),
    )
    .all()
    .filter((f) => {
      if (f.size <= 0 || !isDownloadableAsset(f.name)) return false;
      if (f.type === 'GITHUB') return isSafeHttpUrl(f.url);
      const local = parseLocalUrl(f.url);
      if (f.type !== 'UPLOAD' || local?.projectId !== project) return false;
      try {
        const file = path.resolve(
          findRepoRoot(process.cwd()),
          process.env.UPLOAD_ROOT?.trim() || 'data/uploads',
          String(project),
          local.fileName,
        );
        const stat = lstatSync(/* turbopackIgnore: true */ file);
        return stat.isFile() && stat.size === f.size;
      } catch {
        return false;
      }
    });
  if (!files.length) return false;
  const visibility = db
    .select({ value: projects.github_visibility })
    .from(projects)
    .where(eq(projects.id, project))
    .get()?.value;
  const rules = db
    .select({ github: siteRules.github, direct: siteRules.direct })
    .from(sites)
    .leftJoin(siteRules, eq(siteRules.site_id, sites.id))
    .where(and(eq(sites.project_id, project), eq(sites.status, 'ACTIVE')))
    .all();
  return (rules.length ? rules : [{ direct: true, github: true }]).every((rule) => {
    const usable = files.filter(
      (f) =>
        rule.direct !== false ||
        (f.type === 'GITHUB' && rule.github !== false && visibility !== 'DISABLED'),
    );
    return (
      usable.length > 0 &&
      required.every((platform) => usable.some((f) => classifyAsset(f.name).platform === platform))
    );
  });
}

// 仅自动策略因缺包暂缓的版本可自动恢复，保留人工待审、排期和归档。
export function reconcilePublication(db: Db, id: number) {
  const row = db.select().from(releases).where(eq(releases.id, id)).get();
  if (
    !row ||
    row.draft ||
    row.upstream_missing ||
    (!row.awaiting_assets && !['ACTIVE', 'PRERELEASE'].includes(row.status))
  )
    return;
  const ready = releaseReady(db, row.project_id, id);
  if (ready === !row.awaiting_assets) return;
  db.update(releases)
    .set({
      status: ready ? (row.prerelease ? 'PRERELEASE' : 'ACTIVE') : 'DRAFT',
      awaiting_assets: !ready,
      ...(ready ? { visible_since: new Date() } : {}),
      updated_at: new Date(),
    })
    .where(eq(releases.id, id))
    .run();
}

export function publishScheduled(db: Db, now = new Date()) {
  const where = and(
    eq(releases.status, 'DRAFT'),
    eq(releases.draft, false),
    eq(releases.upstream_missing, false),
    isNotNull(releases.scheduled_at),
    lte(releases.scheduled_at, now),
  );
  return db.transaction(
    (tx) => {
      const eligible = tx
        .select({ id: releases.id, project: releases.project_id })
        .from(releases)
        .where(where)
        .all()
        .filter((row) => releaseReady(tx, row.project, row.id))
        .map((row) => row.id);
      if (!eligible.length) return 0;
      const rows = tx
        .update(releases)
        .set({
          status: sql`case when prerelease=1 then 'PRERELEASE' else 'ACTIVE' end`,
          scheduled_at: null,
          awaiting_assets: false,
          visible_since: now,
          updated_at: now,
        })
        .where(inArray(releases.id, eligible))
        .returning({ id: releases.id, status: releases.status })
        .all();
      for (const row of rows)
        tx.insert(auditLogs)
          .values({
            action: 'release.publish_scheduled',
            actor: 'maintenance',
            entity_type: 'release',
            entity_id: row.id,
            after: { status: row.status },
          })
          .run();
      return rows.length;
    },
    { behavior: 'immediate' },
  );
}
