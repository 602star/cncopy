import { syncHealth } from './sync-health';
import {
  and,
  eq,
  sql,
  projects,
  sites,
  rolloutSites,
  siteRules,
  siteHosts,
  contentState,
  importRows,
  releaseReady,
  type Db,
} from '@cncopy/db';
import {
  resolveReleaseAlert,
  preferredDownloadRelease,
  downloadMatrix,
  downloadHealth,
  gatewaySnapshot,
} from '@cncopy/services';
import { classifyAsset, isDownloadableAsset } from '@cncopy/shared';
import { parseSiteContent } from '@cncopy/site-bundle';
import { diagnostics } from './seo-diagnostics';
import { writeAuditInTransaction } from './audit';

export const kinds = ['download', 'missing', 'license', 'sync', 'files', 'pan', 'content'] as const;
// 与默认下载页相同的版本顺序。草稿和公开版本独立定位，避免补到其他版本。
export const workRelease = sql`case
  when w.kind in ('download','missing') then
    (select id from releases where project_id=w.project_id and draft=0 and status in ('ACTIVE','PRERELEASE')
     order by prerelease,published_at desc,id desc limit 1)
  when w.kind='files' then
    (select id from releases where project_id=w.project_id and status='DRAFT' and awaiting_assets=1 and upstream_missing=0
     order by published_at desc,id desc limit 1)
  end`;

export function refreshWork(db: Db, projectId?: number) {
  return reconcileWork(db, projectId).count;
}

function reconcileWork(db: Db, projectId?: number) {
  const now = Math.floor(Date.now() / 1000);
  const check = downloadMatrix(db, projectId);
  const scope = projectId === undefined ? sql`` : sql`and p.id=${projectId}`;
  const gateway = gatewaySnapshot(db).some((n) => n.health === 'ready');
  let checked = false;
  let healthy = true;
  const found = new Map<string, { project_id: number; kind: string; detail: string }>();
  function add(project_id: number, kind: (typeof kinds)[number], detail: string) {
    const key = project_id + '/' + kind;
    const existing = found.get(key);
    if (existing) existing.detail += '；' + detail;
    else found.set(key, { project_id, kind, detail });
  }
  for (const p of db.all<{
    id: number;
    missing: string | null;
    review: string | null;
    license: number | null;
    github_repo: string | null;
    github_owner: string | null;
    sync_status: string | null;
    consecutive_failures: number;
    last_sync_at: number | null;
    next_sync_at: number | null;
    last_error: string | null;
  }>(sql`
 select p.id,p.github_repo,p.github_owner,p.last_sync_at,p.next_sync_at,p.sync_status,p.consecutive_failures,p.last_error,
 authorization_expires_at license,
 (select tag from releases r where r.project_id=p.id and r.status='DRAFT' and r.draft=0 and r.awaiting_assets=0 and r.scheduled_at is null and upstream_missing=0 order by r.published_at desc,r.id desc limit 1) review,(select tag from releases r where r.project_id=p.id and r.status='DRAFT' and r.awaiting_assets=1 and upstream_missing=0 order by r.published_at desc,r.id desc limit 1) missing
 from projects p where p.status='ACTIVE' ${scope}`)) {
    if (p.review) add(p.id, 'content', p.review + ' 版本待审核');
    if (p.missing) add(p.id, 'files', p.missing + ' 缺包或缺少可用渠道');
    if (p.license && p.license <= now + 30 * 86400)
      add(
        p.id,
        'license',
        (p.license <= now ? '已过期 ' : '即将到期 ') +
          new Date(p.license * 1000).toISOString().slice(0, 10),
      );
    const state = syncHealth({
      ...p,
      last_sync_at: p.last_sync_at ? new Date(p.last_sync_at * 1000) : null,
      next_sync_at: p.next_sync_at ? new Date(p.next_sync_at * 1000) : null,
    }, now * 1000);
    if (state !== '同步正常' && state !== '未配置仓库')
      add(p.id, 'sync', state === '同步失败' && p.last_error ? state + ' · ' + p.last_error : state);
  }
  for (const s of db.all<{
    id: number;
    domain: string;
    active: number;
    visibility: string;
    direct: number;
    review: number;
  }>(sql`select p.id,s.domain,s.status='ACTIVE' active,case when r.github=0 then 'DISABLED' else p.github_visibility end visibility,
 coalesce(r.direct,1) direct,(c.site_id is null or c.draft_revision_id is not c.published_revision_id) review
 from sites s join projects p on p.id=s.project_id left join site_rules r on r.site_id=s.id left join site_contents c on c.site_id=s.id where p.status='ACTIVE' and s.status!='DISABLED' ${scope}`)) {
    if (s.review) add(s.id, 'content', s.domain + ' 内容待核对');
    if (s.active) {
      const state = check(s.id, s.visibility, gateway && !!s.direct);
      checked = true;
      if (!state.ok) healthy = false;
      if (!state.ok && !(state.unpublished && found.has(s.id + '/files'))) {
        add(s.id, state.missingFiles ? 'missing' : 'download', s.domain + ' ' + state.detail);
      }
    }
  }
  for (const r of db.all<{
    id: number;
    tag: string;
    provider: string;
  }>(sql`select p.id,r.tag,d.provider from projects p
 join asset_distributions d on d.project_id=p.id and d.type='PAN' and d.status in ('PENDING','READY','AUTH_REQUIRED','INVALID')
 join releases r on r.id=(select id from releases where project_id=p.id and draft=0 and status in ('ACTIVE','PRERELEASE') order by prerelease,published_at desc,id desc limit 1)
 left join pan_uploads u on u.distribution_id=d.id
 where p.status='ACTIVE' ${scope} and (d.status in ('PENDING','INVALID') or d.pan_health='dead' or u.release_id is not r.id)
 and exists(select 1 from sites s left join site_rules sr on sr.site_id=s.id where s.project_id=p.id and s.status<>'DISABLED' and coalesce(sr.pan,1)=1)
 and not exists(select 1 from project_policy pol where pol.project_id=p.id and d.provider not in (select value from json_each(pol.providers)))`))
    add(r.id, 'pan', r.provider + ' · ' + r.tag);
  db.transaction(
    (tx) => {
      // 批量对账，保留持续故障的首次发生时间和认领人。
      const payload = JSON.stringify([...found.values()]);
      tx.run(sql`insert into work_items(project_id,kind,detail,opened)
 select value->>'project_id',value->>'kind',value->>'detail',${now} from json_each(${payload}) where true
 on conflict(project_id,kind) do update set detail=excluded.detail,opened=case when resolved is null then opened else excluded.opened end,
 owner=case when resolved is null then owner end,resolved=null where resolved is not null or detail<>excluded.detail`);
      tx.run(sql`with current as materialized (select value->>'project_id' pid,value->>'kind' kind from json_each(${payload}))
 update work_items set resolved=${now} where resolved is null ${projectId === undefined ? sql`` : sql`and project_id=${projectId}`} and (project_id,kind) not in (select pid,kind from current)`);
    },
    { behavior: 'immediate' },
  );
  return { count: found.size, recovered: checked && healthy };
}

// 仅复查发生变更的项目，失败时保留已成功的文件写入，下一轮巡检重试。
export async function recheckRelease(db: Db, projectId: number) {
  try {
    if (reconcileWork(db, projectId).recovered) await resolveReleaseAlert(db, projectId);
  } catch (error) {
    console.error('发布后复查失败', projectId, error);
  }
}

export function preflight(db: Db, id: number) {
  const site = db.select().from(sites).where(eq(sites.id, id)).get();
  if (!site || site.status !== 'DRAFT') throw new Error('需要草稿站点');
  const project = db.select().from(projects).where(eq(projects.id, site.project_id)).get()!;
  if (
    project.status !== 'ACTIVE' ||
    !project.authorization_note?.trim() ||
    (project.authorization_expires_at && +project.authorization_expires_at <= Date.now())
  )
    throw new Error('请核对项目状态及授权');
  const hosts = db
    .select()
    .from(siteHosts)
    .where(and(eq(siteHosts.site_id, id), eq(siteHosts.enabled, true)))
    .all();
  const primary = hosts.filter((h) => h.host_type === 'PRIMARY');
  if (primary.length !== 1 || primary[0]?.hostname !== site.domain || !primary[0].is_canonical)
    throw new Error('主域配置不一致');
  const state = contentState(db, id);
  if (!state || state.draft_revision_id !== state.published_revision_id)
    throw new Error('请预览并发布中文内容');
  const content = parseSiteContent(JSON.parse(state.content_json));
  const tags = new Set(
    db
      .all<{ tag: string }>(
        sql`select tag from releases where project_id=${project.id} and draft=0 and status in ('ACTIVE','PRERELEASE')`,
      )
      .map((r) => r.tag),
  );
  const release = preferredDownloadRelease(db, project.id);
  const platforms = new Set(
    db
      .all<{ name: string }>(
        sql`select name from release_assets where withdrawn=0 and size>0 and release_id=${release?.id ?? 0}`,
      )
      .filter((a) => isDownloadableAsset(a.name))
      .map((a) => classifyAsset(a.name).platform),
  );
  const issues = diagnostics(site.domain, site.seo_json, content, tags, platforms);
  if (issues.length) throw new Error(issues.join('，'));
  if (
    db.get(
      sql`select 1 from sites where id<>${id} and lower(trim(json_extract(seo_json,'$.title')))=lower(trim(${String(site.seo_json.title)}))`,
    )
  )
    throw new Error('首页 SEO 标题重复');
  const flags = db.select().from(siteRules).where(eq(siteRules.site_id, id)).get();
  if (
    !release ||
    !releaseReady(db, project.id, release.id) ||
    !downloadHealth(
      db,
      project.id,
      flags?.github === false ? 'DISABLED' : project.github_visibility,
      flags?.direct !== false && gatewaySnapshot(db).some((g) => g.health === 'ready'),
    ).ok
  )
    throw new Error('请核对必需平台和站点可用渠道');
  return { site, hosts, release };
}

export async function rollout(
  db: Db,
  batch: string,
  id: number,
  action: 'launch' | 'rollback' | 'verify',
  request: typeof fetch = fetch,
) {
  const row = db
    .select()
    .from(importRows)
    .where(and(eq(importRows.batch, batch), eq(importRows.site_id, id)))
    .get();
  if (!row || row.state !== 'done') throw new Error('该站点尚未在本批次完成接入');
  const change = (state: string, detail: string, status?: 'ACTIVE' | 'DRAFT') =>
    db.transaction(
      (tx) => {
        const record = { batch, site_id: id, state, detail, updated: Date.now() };
        if (status)
          tx.update(sites).set({ status, updated_at: new Date() }).where(eq(sites.id, id)).run();
        tx.insert(rolloutSites)
          .values(record)
          .onConflictDoUpdate({ target: rolloutSites.site_id, set: record })
          .run();
        writeAuditInTransaction(tx, {
          entity_type: 'site',
          entity_id: id,
          action: 'rollout.' + state,
          after: record,
        });
      },
      { behavior: 'immediate' },
    );
  const current = () => db.select().from(rolloutSites).where(eq(rolloutSites.site_id, id)).get();
  const existing = current();
  if (action === 'rollback') {
    if (existing?.batch !== batch || !['live', 'checking', 'failed'].includes(existing.state))
      throw new Error('仅能回退本批已启用的站点');
    change('rolledback', '已回退为草稿', 'DRAFT');
    return;
  }
  if (action === 'launch') {
    db.transaction(
      (tx) => {
        if (
          tx.get(
            sql`select 1 from rollout_sites where batch=${batch} and state in ('failed','checking')`,
          )
        )
          throw new Error('上批有失败或未完成探测，请复查或回退');
        preflight(tx, id);
        change('checking', '检查中', 'ACTIVE');
      },
      { behavior: 'immediate' },
    );
  } else if (existing?.batch !== batch || !['checking', 'failed', 'live'].includes(existing.state))
    throw new Error('没有待复查的上线记录');
  const generation = current()!;
  const site = db.select().from(sites).where(eq(sites.id, id)).get()!;
  if (site.status !== 'ACTIVE') throw new Error('站点状态已变化');
  const base = 'https://' + site.domain;
  const aliases = db
    .select()
    .from(siteHosts)
    .where(
      and(eq(siteHosts.site_id, id), eq(siteHosts.enabled, true), eq(siteHosts.host_type, 'ALIAS')),
    )
    .all();
  const probes = ['/', '/download', '/robots.txt', '/sitemap.xml']
    .map((path) => base + path)
    .concat(aliases.map((h) => 'https://' + h.hostname + '/'));
  const errors: string[] = [];
  await Promise.all(
    probes.map(async (url, i) => {
      try {
        const res = await request(url, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
        if (i >= 4) {
          const location = res.headers.get('location');
          if (
            ![301, 302, 307, 308].includes(res.status) ||
            !location ||
            new URL(location, url).origin !== base
          )
            throw Error();
        } else {
          if (!res.ok) throw Error();
          const text = await res.text();
          if (
            !text.trim() ||
            (i === 1 && !/下载|download/i.test(text)) ||
            (i === 2 && !/user-agent:/i.test(text)) ||
            (i === 3 && !/<(urlset|sitemapindex)/.test(text))
          )
            throw Error();
        }
      } catch {
        errors.push(url);
      }
    }),
  );
  db.transaction(
    () => {
      const currentRow = current();
      if (
        currentRow?.state === 'rolledback' ||
        currentRow?.updated !== generation.updated ||
        currentRow?.batch !== batch
      )
        throw new Error('上线状态已变更');
      change(
        errors.length ? 'failed' : 'live',
        errors.length
          ? '探测失败 ' + errors.join('、')
          : 'HTTPS、下载、跳转、robots 和站点地图正常',
      );
    },
    { behavior: 'immediate' },
  );
  if (errors.length) throw new Error('探测失败，后续启用已暂停');
}
