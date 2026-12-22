import { sql, type Db } from '@cncopy/db';
import {
  isDownloadableAsset,
  resolvePanRedirectUrl,
  type DistributionStatus,
} from '@cncopy/shared';
import { DEMO_SITE_ID, demoDownloadEntry } from './demo-site';

export interface DownloadEntry {
  label: string;
  href: string;
  available: boolean;
}

// 一页目录只查当前页的项目，不能把其他站点的渠道开关或网盘地址带给浏览器。
export function downloadEntries(db: Db, ids: number[]) {
  const result = new Map<number, DownloadEntry>();
  if (!ids.length) return result;
  if (ids.includes(DEMO_SITE_ID)) {
    result.set(DEMO_SITE_ID, demoDownloadEntry());
  }
  const dbIds = ids.filter((id) => id !== DEMO_SITE_ID);
  if (!dbIds.length) return result;
  const selected = JSON.stringify(dbIds);
  const rows = db.all<{ site: number; tag: string; name: string; prerelease: number }>(sql`
    select s.id site,r.tag,a.name,r.prerelease
    from sites s join projects p on p.id=s.project_id
    left join site_rules sr on sr.site_id=s.id
    join releases r on r.project_id=p.id
    join release_assets a on a.release_id=r.id and a.project_id=p.id
    where s.id in (select value from json_each(${selected}))
      and r.draft=0 and r.status in ('ACTIVE','PRERELEASE') and r.issue_note is null
      and a.withdrawn=0 and a.size>0 and exists (
        select 1 from asset_distributions d where d.asset_id=a.id
        and d.status in ('READY','AUTH_REQUIRED')
        and ((coalesce(sr.direct,1)=1 and d.type in ('UPLOAD','GITHUB'))
          or (coalesce(sr.github,1)=1 and p.github_visibility<>'DISABLED' and d.type='GITHUB')))
    order by r.prerelease,r.published_at desc,r.id desc`);
  for (const row of rows) {
    if (result.has(row.site) || !isDownloadableAsset(row.name)) continue;
    result.set(row.site, {
      label: row.prerelease ? '查看预发布版 ' + row.tag : '下载 ' + row.tag,
      href: '/download?tag=' + encodeURIComponent(row.tag),
      available: true,
    });
  }
  const unresolved = dbIds.filter((id) => !result.has(id));
  if (unresolved.length) {
    const links = db.all<{ site: number; status: DistributionStatus; url: string | null }>(sql`
      select s.id site,d.status,d.url from sites s left join site_rules sr on sr.site_id=s.id
      join asset_distributions d on d.project_id=s.project_id and d.type='PAN'
      where s.id in (select value from json_each(${JSON.stringify(unresolved)}))
        and coalesce(sr.pan,1)=1 and coalesce(d.pan_health,'unknown')<>'dead'`);
    for (const link of links) {
      if (resolvePanRedirectUrl({ type: 'PAN', status: link.status, url: link.url })) {
        result.set(link.site, {
          label: '查看网盘下载',
          href: '/download#pan-downloads',
          available: true,
        });
      }
    }
  }
  return result;
}

export function releaseInfo(tag: string | null): DownloadEntry {
  return tag
    ? { label: '查看更新说明', href: '/releases/' + encodeURIComponent(tag), available: false }
    : { label: '查看使用教程', href: '/guides', available: false };
}
