import { eq, settings, SETTINGS_KEYS, sql, type Db } from '@cncopy/db';
import { downloadEntries, releaseInfo } from './download-entry';
import { formatDate } from './format';
import { getSearchCache, setSearchCache } from './search-cache';

type Entry = {
  name: string;
  project: string;
  category: string | null;
  tags: string;
  tag: string | null;
  published: number | null;
  domain: string;
  position: number;
};
function visible(db: Db, domain: string) {
  const legacy =
    db.select().from(settings).where(eq(settings.key, SETTINGS_KEYS.DIRECTORY_DOMAINS)).get()
      ?.value ?? '';
  const names = JSON.stringify(
    legacy
      .toLowerCase()
      .split(/[，,\s]+/)
      .filter(Boolean),
  );
  return sql`from sites s join projects p on p.id=s.project_id
 join site_hosts h on h.site_id=s.id and h.hostname=s.domain and h.enabled=1 and h.host_type='PRIMARY'
 left join directory_sites d on d.site_id=s.id
 where s.status='ACTIVE' and p.status='ACTIVE' and p.github_visibility='PUBLIC'
 and (s.domain=${domain} or coalesce(d.listed,s.domain in (select value from json_each(${names}))))`;
}
function mapped(r: Entry, domain: string) {
  return {
    name: r.name,
    project: r.project,
    group: r.category,
    tags: JSON.parse(r.tags) as string[],
    tag: r.tag,
    date: formatDate(r.published === null ? null : new Date(r.published * 1000)),
    rank: r.position,
    base: r.domain === domain ? '' : 'https://' + r.domain,
  };
}
export function directoryPage(
  db: Db,
  domain: string,
  options: { q?: string; group?: string; page?: number; popular?: boolean; rank?: boolean } = {},
) {
  const page = Math.min(100000, Math.max(1, Math.floor(options.page || 1))),
    size = 24;
  const q = (options.q ?? '').trim().slice(0, 128),
    group = options.group ?? '';
  const source = visible(db, domain);
  let popularity = '[]';
  if (options.popular || options.rank) {
    const key = 'directory-counts:7d';
    popularity = getSearchCache<string>(key) ?? '';
    if (!popularity) {
      popularity = JSON.stringify(
        db.all(
          sql`select site_id id,count(*) n from download_events where created_at>=unixepoch()-604800 and (channel in ('github','free_direct','redeem_success') or channel like 'pan:%') group by site_id`,
        ),
      );
      setSearchCache(key, popularity);
    }
  }
  const entries = db.all<
    Entry & { id: number; total: number }
  >(sql`with hits as (select value->>'id' id,value->>'n' n from json_each(${popularity})),
 allowed as (select s.id,coalesce(nullif(s.name_zh,''),p.name) name,p.name project,p.tags,p.group_name category,s.domain,
 (select id from releases where project_id=p.id and draft=0 and prerelease=0 and status='ACTIVE' order by published_at desc,id desc limit 1) rid ${source}),
 ranked as (select a.*,r.tag,r.published_at published,case when hits.n>0 then row_number() over(order by hits.n desc,a.id) else 0 end position
 from allowed a left join releases r on r.id=a.rid left join hits on hits.id=a.id)
 select *,count(*) over() total from ranked where (${group}='' or category=${group}) and (${q}='' or instr(lower(name||' '||project||' '||coalesce(category,'')||' '||tags||' '||coalesce(tag,'')),lower(${q}))>0)
 order by ${options.popular ? sql`case when position>0 then position else 2147483647 end,` : sql``} published desc,id limit ${size} offset ${(page - 1) * size}`);
  const categories = db.all<{ category: string | null; n: number }>(
    sql`select p.group_name category,count(*) n ${source} group by p.group_name`,
  );
  const actions = downloadEntries(db,entries.map(r=>r.id));
  return {
    entries: entries.map((r) => ({...mapped(r,domain), action: actions.get(r.id) ?? releaseInfo(r.tag)})),
    total: entries[0]?.total ?? 0,
    size,
    groups: categories.flatMap((r) => (r.category ? [r.category] : [])),
    count: categories.reduce((n, r) => n + r.n, 0),
  };
}
export function directory(db: Db, domain: string, rank = false) {
  return directoryPage(db, domain, { rank }).entries;
}
export function recommendations(db: Db, domain: string) {
  const src = visible(db, domain);
  return db
    .all<Entry>(
      sql`with allowed as (select s.id,s.domain,p.name project,coalesce(nullif(s.name_zh,''),p.name) name,p.tags,p.group_name category,p.id pid ${src}),
 picks as (select a.*,(case when cur.category=a.category then 2 else 0 end)+(select count(*) from json_each(a.tags) where value in (select value from json_each(cur.tags))) score
 from allowed a join allowed cur on cur.domain=${domain} where a.domain<>cur.domain)
 select picks.*,0 position,r.tag,r.published_at published from picks left join releases r on r.id=(select id from releases where project_id=picks.pid and draft=0 and prerelease=0 and status='ACTIVE' order by published_at desc,id desc limit 1)
 where score>0 order by score desc,published desc,picks.id limit 3`,
    )
    .map((r) => mapped(r, domain));
}
