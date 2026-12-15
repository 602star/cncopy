import {
  and,
  desc,
  downloadEvents,
  gte,
  eq,
  inArray,
  projects,
  releases,
  settings,
  SETTINGS_KEYS,
  siteHosts,
  sites,
  sql,
  type Db,
} from '@cncopy/db';
import { getSearchCache, setSearchCache } from './search-cache';
import { formatDate } from './format';

// 仅展示允许公开的站点摘要，不合并站内全文检索结果或账号数据。
export function directory(db: Db, domain: string, rank = false) {
  const list =
    db.select().from(settings).where(eq(settings.key, SETTINGS_KEYS.DIRECTORY_DOMAINS)).get()
      ?.value ?? '';
  const domains = [
    domain,
    ...list
      .toLowerCase()
      .split(/[，,\s]+/)
      .filter(Boolean)
      .slice(0, 200),
  ];
  const popularity = new Map<number, number>();
  if (rank) {
    const key = 'popular:7d';
    let counts = getSearchCache<{ id: number; n: number }[]>(key);
    if (!counts) {
      counts = db
        .select({ id: downloadEvents.site_id, n: sql<number>`count(*)` })
        .from(downloadEvents)
        .where(
          and(
            gte(downloadEvents.created_at, new Date(Date.now() - 7 * 86400000)),
            sql`(${downloadEvents.channel} IN ('github','free_direct','redeem_success') OR ${downloadEvents.channel} LIKE 'pan:%')`,
          ),
        )
        .groupBy(downloadEvents.site_id)
        .all();
      setSearchCache(key, counts);
    }
    for (const r of counts) popularity.set(r.id, r.n);
  }
  const latest = db
    .select({ id: releases.id })
    .from(releases)
    .where(
      and(
        eq(releases.project_id, projects.id),
        eq(releases.status, 'ACTIVE'),
        eq(releases.prerelease, false),
        eq(releases.draft, false),
      ),
    )
    .orderBy(desc(releases.published_at), desc(releases.id))
    .limit(1);
  const rows = db
    .select({
      id: sites.id,
      site: sites.name_zh,
      project: projects.name,
      domain: sites.domain,
      tags: projects.tags,
      group: projects.group_name,
      tag: releases.tag,
      date: releases.published_at,
    })
    .from(sites)
    .innerJoin(projects, eq(projects.id, sites.project_id))
    .innerJoin(
      siteHosts,
      and(eq(siteHosts.site_id, sites.id), eq(siteHosts.hostname, sites.domain)),
    )
    .leftJoin(releases, sql`${releases.id} = (${latest})`)
    .where(
      and(
        inArray(sites.domain, domains),
        eq(sites.status, 'ACTIVE'),
        eq(projects.status, 'ACTIVE'),
        eq(siteHosts.enabled, true),
        eq(siteHosts.host_type, 'PRIMARY'),
        eq(projects.github_visibility, 'PUBLIC'),
      ),
    )
    .orderBy(desc(releases.published_at), sites.id)
    .all();
  const order = rows
    .filter((row) => popularity.has(row.id))
    .sort((a, b) => popularity.get(b.id)! - popularity.get(a.id)!);
  return rows.map((row) => ({
    rank: order.indexOf(row) + 1,
    name: row.site || row.project,
    project: row.project,
    group: row.group,
    tags: row.tags ?? [],
    tag: row.tag,
    date: formatDate(row.date),
    base: row.domain === domain ? '' : 'https://' + row.domain,
  }));
}

export function relatedSoftware(entries: ReturnType<typeof directory>) {
  const current = entries.find((item) => !item.base);
  if (!current) return [];
  const score = (item: typeof current) =>
    (current.group && item.group === current.group ? 2 : 0) +
    item.tags.filter((t) => current.tags.includes(t)).length;
  return entries
    .filter((item) => item.base && score(item) > 0)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 3);
}
