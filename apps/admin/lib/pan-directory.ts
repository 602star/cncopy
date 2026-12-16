import { createHash } from 'node:crypto';
import {
  alias,
  and,
  asc,
  assetDistributions as channels,
  count,
  eq,
  inArray,
  panUploads,
  projects,
  releases,
  sql,
  type Db,
} from '@cncopy/db';
import { preferredReleaseId } from '@cncopy/services';
import { projectColumns } from './project-columns';

// 仅比较会被编辑的字段。后台巡检的时间更新不应使打开的表单失效。
export function panRevision(row: typeof channels.$inferSelect, releaseId: number | null) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.project_id,
        row.provider,
        row.url,
        row.access_code,
        row.status,
        row.sort_order,
        releaseId,
      ]),
    )
    .digest('hex');
}

export function panProjects(db: Db) {
  const latest = alias(releases, 'latest');
  return db
    .select({ ...projectColumns, release: { id: latest.id, tag: latest.tag } })
    .from(projects)
    .leftJoin(latest, eq(latest.id, preferredReleaseId(db, projects.id)))
    .orderBy(asc(projects.name))
    .all();
}

export function panDirectory(db: Db) {
  const projects = panProjects(db);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const distributions = db
    .select({
      row: channels,
      uploaded: { id: releases.id, tag: releases.tag },
      confirmed_at: panUploads.confirmed_at,
    })
    .from(channels)
    .leftJoin(panUploads, eq(channels.id, panUploads.distribution_id))
    .leftJoin(releases, eq(releases.id, panUploads.release_id))
    .where(eq(channels.type, 'PAN'))
    .orderBy(asc(channels.id))
    .all()
    .map(({ row, uploaded, confirmed_at }) => {
      const project = byId.get(row.project_id!);
      const {
        id,
        project_id,
        type,
        provider,
        url,
        access_code,
        status,
        sort_order,
        pan_health,
        verified_at,
      } = row;
      return {
        id,
        project_id,
        type,
        provider,
        url,
        access_code,
        status,
        sort_order,
        pan_health,
        verified_at,
        project_name: project?.name ?? null,
        release: project?.release ?? null,
        uploaded,
        confirmed_at,
        revision: panRevision(row, uploaded?.id ?? null),
      };
    });
  return { projects, distributions };
}

// 仅统计正在分发且需要核对的渠道，停用和失效链接从异常入口处理。
export function panReminderCount(db: Db) {
  const latest = alias(releases, 'latest');
  return (
    db
      .select({ total: count() })
      .from(channels)
      .innerJoin(projects, eq(projects.id, channels.project_id))
      .innerJoin(latest, eq(latest.id, preferredReleaseId(db, projects.id)))
      .leftJoin(panUploads, eq(panUploads.distribution_id, channels.id))
      .where(
        and(
          eq(channels.type, 'PAN'),
          inArray(channels.status, ['READY', 'AUTH_REQUIRED']),
          sql`${channels.pan_health} is not 'dead'`,
          sql`${panUploads.release_id} is not ${latest.id}`,
        ),
      )
      .get()?.total ?? 0
  );
}
