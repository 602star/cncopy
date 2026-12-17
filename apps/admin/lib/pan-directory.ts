import { PAN_PROVIDER_LABELS } from '@cncopy/shared';
import { createHash } from 'node:crypto';
import {
  alias,
  and,
  asc,
  assetDistributions as channels,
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

const panEnabled = sql`(not exists(select 1 from sites where project_id=p.id) or exists(select 1 from sites s left join site_rules sr on sr.site_id=s.id where s.project_id=p.id and s.status!='DISABLED' and coalesce(sr.pan,1)=1))
 and not exists(select 1 from project_policy pol where pol.project_id=p.id and d.provider not in (select value from json_each(pol.providers)))`;
export function panProjects(db: Db, ids?: number[]) {
  const latest = alias(releases, 'latest');
  return db
    .select({ ...projectColumns, release: { id: latest.id, tag: latest.tag } })
    .from(projects)
    .leftJoin(latest, eq(latest.id, preferredReleaseId(db, projects.id)))
    .where(ids ? inArray(projects.id, ids) : undefined)
    .orderBy(asc(projects.name))
    .all();
}

export function panDirectory(db: Db, ids?: number[]) {
  const projects = panProjects(db, ids);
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
    .where(and(eq(channels.type, 'PAN'), ids ? inArray(channels.project_id, ids) : undefined))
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
  return panCounts(db).outdated;
}
export function panCounts(db: Db) {
  const totals = (tx: Db) =>
    tx.get<{ pending: number; outdated: number }>(
      sql`select coalesce(sum(pending),0) pending,coalesce(sum(outdated),0) outdated
       from pan_summary m join projects p on p.id=m.project_id where p.status='ACTIVE'`,
    )!;
  const cached = db.get<{ missing: number; pending: number; outdated: number }>(sql`
    select count(*)-count(m.project_id) missing,coalesce(sum(m.pending),0) pending,coalesce(sum(m.outdated),0) outdated
    from projects p left join pan_summary m on m.project_id=p.id where p.status='ACTIVE'`)!;
  if (!cached.missing) return { pending: cached.pending, outdated: cached.outdated };
  return db.transaction(
    (tx) => {
      tx.run(sql`insert into pan_summary(project_id,pending,outdated)
      select p.id,count(*) filter(where d.status='PENDING'),
      count(*) filter(where d.status in ('READY','AUTH_REQUIRED') and d.pan_health is not 'dead' and u.release_id is not v.id and v.id is not null)
      from projects p
      left join asset_distributions d on d.project_id=p.id and d.type='PAN' and ${panEnabled}
      left join pan_uploads u on u.distribution_id=d.id
      left join releases v on v.id=(select id from releases where project_id=p.id and draft=0 and status in ('ACTIVE','PRERELEASE') order by prerelease,published_at desc,id desc limit 1)
      where not exists(select 1 from pan_summary m where m.project_id=p.id) group by p.id`);
      return totals(tx);
    },
    { behavior: 'immediate' },
  );
}

// 匹配、计数与分页使用精简字段，只为本页关联的项目读取完整分享和版本确认。
export function pagedPan(db: Db, p: URLSearchParams) {
  const q = p.get('q')?.trim().slice(0, 128) ?? '',
    provider = p.get('provider') || '',
    group = p.get('group') || '',
    tag = p.get('tag') || '';
  const tab = ['pending', 'ready', 'issues', 'updates'].find((k) => k === p.get('tab')) ?? 'all',
    grouped = p.get('grouped') === 'true';
  const page = Math.max(1, Math.floor(Number(p.get('page')) || 1)),
    size = grouped ? 5 : 15;
  const sorting = new Map([
    ['id', 'id'],
    ['project', 'name'],
    ['provider', 'provider'],
    ['status', 'status'],
    ['sort_order', 'sort_order'],
  ]);
  const order = sql.raw(
    (sorting.get(p.get('sort') || '') || 'id') +
      (p.get('dir') === 'desc' ? ' desc' : ' asc') +
      ',id',
  );
  const cte = sql`with candidates as (
 select d.id,d.project_id,p.name,d.provider,d.status,d.sort_order,
 d.status='PENDING' pending,d.status='READY' and d.pan_health is not 'dead' ready,
 (d.status in ('INVALID','AUTH_REQUIRED') or d.pan_health in ('dead','unknown')) issues,
 (d.status in ('READY','AUTH_REQUIRED') and d.pan_health is not 'dead' and v.id is not null and u.release_id is not v.id) updates,
 (p.status='ACTIVE' and ${panEnabled}) enabled
 from asset_distributions d join projects p on p.id=d.project_id
 left join pan_uploads u on u.distribution_id=d.id
 left join releases v on v.id=(select id from releases where project_id=p.id and draft=0 and status in ('ACTIVE','PRERELEASE') order by prerelease,published_at desc,id desc limit 1)
 where d.type='PAN' and (${provider}='' or d.provider=${provider})
 and (${group}='' or (${group}='-' and p.group_name is null) or p.group_name=${group.slice(1)})
 and (${tag}='' or (${tag}='-' and json_array_length(p.tags)=0) or exists(select 1 from json_each(p.tags) where value=${tag.slice(1)}))
 and (${q}='' or case when ${/^#\d+$/.test(q) ? 1 : 0}=1 then p.id=${/^#\d+$/.test(q) ? q.slice(1) : '0'} else instr(lower(p.name||' #'||p.id||' '||p.key||' '||coalesce(p.group_name,'')||' '||p.tags||' '||coalesce(v.tag,'')||' '||coalesce(d.url,'')||' '||coalesce(json_extract(${JSON.stringify(PAN_PROVIDER_LABELS)},'$.'||d.provider),d.provider)),lower(${q}))>0 end)
 ),matches as(select * from candidates where case ${tab} when 'ready' then ready when 'issues' then enabled and issues when 'pending' then enabled and pending when 'updates' then enabled and updates else 1 end)`;
  const counts = db.get<
    Record<string, number>
  >(sql`${cte} select count(*) as "all",coalesce(sum(pending and enabled),0) pending,coalesce(sum(ready),0) ready,coalesce(sum(issues and enabled),0) issues,coalesce(sum(updates and enabled),0) updates,
 (select count(distinct project_id) from matches) groups_n from candidates`)!;
  const total = grouped ? counts.groups_n! : (counts[tab] ?? counts.all!);
  const actual = Math.min(page, Math.max(1, Math.ceil(total / size)));
  const offset = (actual - 1) * size;
  const picked = db.all<{ id: number; project_id: number }>(
    sql`${cte} select id,project_id from matches ${grouped ? sql`where project_id in (select project_id from (select project_id,row_number() over(order by ${order}) seq from matches) group by project_id order by min(seq) limit ${size} offset ${offset}) order by ${order}` : sql`order by ${order} limit ${size} offset ${offset}`}`,
  );
  const extra = Number(p.get('pan'));
  const ids = new Set(picked.map((x) => x.project_id));
  if (extra) {
    const r = db.get<{ project_id: number }>(
      sql`select project_id from asset_distributions where type='PAN' and id=${extra}`,
    );
    if (r) ids.add(r.project_id);
  }
  const result = panDirectory(db, [...ids]);
  return { ...result, counts, total, page: actual, ids: picked.map((r) => r.id) };
}
