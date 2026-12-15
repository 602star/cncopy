import {
  and,
  desc,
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
import { formatDate } from './format';

// 仅展示允许公开的站点摘要，不合并站内全文检索结果或账号数据。
export function directory(db: Db, domain: string) {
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
  return db
    .select({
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
    .all()
    .map((row) => ({
      name: row.site || row.project,
      project: row.project,
      group: row.group,
      tags: row.tags ?? [],
      tag: row.tag,
      date: formatDate(row.date),
      base: row.domain === domain ? '' : 'https://' + row.domain,
    }));
}
