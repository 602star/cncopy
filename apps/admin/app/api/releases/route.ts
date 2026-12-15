import {
  initialPublication,
  and,
  count,
  desc,
  eq,
  isNull,
  sql,
  projects,
  releaseAssets,
  releases,
} from '@cncopy/db';
import type { ReleaseStatus } from '@cncopy/shared';
import { ReleaseSource } from '@cncopy/shared';
import { writeAudit } from '@/lib/audit';
import { created, defineApi, err, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/releases?project_id=&status=
 * 后台 Release 列表(带项目名与资产数),按发布时间倒序。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const projectIdRaw = url.searchParams.get('project_id');
    const statusRaw = url.searchParams.get('status');

    const conditions = [];
    if (projectIdRaw) {
      const n = Number(projectIdRaw);
      if (Number.isInteger(n)) conditions.push(eq(releases.project_id, n));
    }
    if (statusRaw) conditions.push(eq(releases.status, statusRaw as ReleaseStatus));

    // 分类条件在 LIMIT 前生效。参数缺省表示不限，空字符串表示未分组或无标签。
    const group = url.searchParams.get('group_name');
    const tag = url.searchParams.get('project_tag');
    if (group !== null)
      conditions.push(group ? eq(projects.group_name, group) : isNull(projects.group_name));
    if (tag !== null)
      conditions.push(
        tag
          ? sql`exists (select 1 from json_each(${projects.tags}) where value = ${tag})`
          : sql`json_array_length(${projects.tags}) = 0`,
      );

    if (url.searchParams.get('view') === 'options') {
      const options = await db
        .select({
          id: releases.id,
          name: releases.name,
          tag: releases.tag,
          project_id: releases.project_id,
          project_name: projects.name,
        })
        .from(releases)
        .innerJoin(projects, eq(releases.project_id, projects.id))
        .where(and(...conditions))
        .orderBy(desc(releases.published_at), desc(releases.id));
      return ok({ releases: options });
    }
    const rows = await db
      .select({
        id: releases.id,
        project_id: releases.project_id,
        project_name: projects.name,
        github_release_id: releases.github_release_id,
        tag: releases.tag,
        name: releases.name,
        published_at: releases.published_at,
        prerelease: releases.prerelease,
        draft: releases.draft,
        status: releases.status,
        scheduled_at: releases.scheduled_at,
        issue_note: releases.issue_note,
        source: releases.source,
        asset_count: count(releaseAssets.id),
      })
      .from(releases)
      .innerJoin(projects, eq(releases.project_id, projects.id))
      .leftJoin(releaseAssets, eq(releaseAssets.release_id, releases.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .groupBy(releases.id, projects.name)
      .orderBy(desc(releases.published_at), desc(releases.id))
      .limit(500);

    return ok({ releases: rows });
  },
});

/**
 * POST /api/releases
 * 手动创建 Release(source=MANUAL)。body: { project_id, tag, name?, body?, prerelease? }。
 */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as {
      project_id?: unknown;
      tag?: unknown;
      name?: unknown;
      body?: unknown;
      prerelease?: unknown;
      review?: unknown;
    } | null;

    const projectId = Number(body?.project_id);
    const tag = typeof body?.tag === 'string' ? body.tag.trim() : '';
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : null;
    const bodyText = typeof body?.body === 'string' && body.body.trim() ? body.body.trim() : null;
    const prerelease = body?.prerelease === true;

    if (!Number.isInteger(projectId) || projectId <= 0) {
      return err('invalid_project_id', 400);
    }
    if (!tag) {
      return err('validation_failed', 400, { message: 'tag 不能为空' });
    }

    const project = (
      await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).limit(1)
    )[0];
    if (!project) return notFound('project_not_found');

    // 同项目内 tag 唯一（应用层查重；手动版本无 github_release_id 唯一键）。
    const dup = (
      await db
        .select({ id: releases.id })
        .from(releases)
        .where(and(eq(releases.project_id, projectId), eq(releases.tag, tag)))
        .limit(1)
    )[0];
    if (dup) return err('duplicate_tag', 409, { message: '该项目的 tag 已存在' });

    const policy = initialPublication(db, projectId);
    const inserted = await db
      .insert(releases)
      .values({
        project_id: projectId,
        github_release_id: null,
        tag,
        name,
        body: bodyText,
        published_at: new Date(),
        prerelease,
        draft: false,
        status:
          body?.review === true
            ? 'DRAFT'
            : prerelease && policy.status === 'ACTIVE'
              ? 'PRERELEASE'
              : policy.status,
        scheduled_at: body?.review === true ? null : policy.scheduled_at,
        source: ReleaseSource.MANUAL,
      })
      .returning();

    const row = inserted[0];
    if (!row) return err('create_failed', 500);

    await writeAudit({
      action: 'release.create_manual',
      entity_type: 'release',
      entity_id: row.id,
      after: { project_id: projectId, tag, source: 'MANUAL' },
      ip,
    });

    return created(row);
  },
});
