import {
  sql,
  and,
  eq,
  asc,
  projects,
  releaseAssets as assets,
  assetDistributions as channels,
} from '@cncopy/db';
import { isDownloadableAsset, resolveGithubRedirectUrl } from '@cncopy/shared';
import { preferredDownloadRelease, officialAsset } from '@cncopy/services';
import { defineApi, err, notFound, ok } from '@/lib/api';

export const GET = defineApi({
  handler: ({ db, request }) => {
    const id = Number(new URL(request.url).searchParams.get('project_id'));
    if (!Number.isSafeInteger(id) || id <= 0) return err('invalid_project_id', 400);
    const project = db
      .select({ visibility: projects.github_visibility })
      .from(projects)
      .where(eq(projects.id, id))
      .get();
    if (!project) return notFound('project_not_found');
    const release = preferredDownloadRelease(db, id);
    if (!release) return ok({ release: null, files: [] });

    const rows = db
      .select({
        id: assets.id,
        name: assets.name,
        size: assets.size,
        browserDownloadUrl: assets.browser_download_url,
        githubDistributionUrl: channels.url,
        status: channels.status,
      })
      .from(assets)
      .leftJoin(channels, and(eq(channels.asset_id, assets.id), eq(channels.type, 'GITHUB')))
      .where(
        and(
          eq(assets.withdrawn, false),
          eq(assets.project_id, id),
          eq(assets.release_id, release.id),
        ),
      )
      .orderBy(asc(assets.name))
      .all();
    const files = rows
      .filter((row) => row.size > 0 && isDownloadableAsset(row.name))
      .map((row) => {
        const url =
          project.visibility === 'PUBLIC' && row.status === 'READY'
            ? resolveGithubRedirectUrl(row)
            : null;
        return {
          id: row.id,
          name: row.name,
          size: row.size,
          github_url: url && officialAsset(url) ? url : null,
        };
      });
    const changes = db.all<{
      provider: string;
      previous: string | null;
      name: string;
      change: string;
    }>(sql`with targets as (select d.provider,d.id,u.release_id,r.tag previous from asset_distributions d left join pan_uploads u on u.distribution_id=d.id left join releases r on r.id=u.release_id where d.project_id=${id} and d.type='PAN' and d.status!='DISABLED' and u.release_id is not ${release.id}
 and not exists(select 1 from project_policy pol where pol.project_id=d.project_id and d.provider not in (select value from json_each(pol.providers))))
 select t.provider,t.previous,a.name,case when b.id is null then '新增' when a.size<>b.size or a.digest is not b.digest then '变更' else '需核对' end change
 from targets t join release_assets a on a.release_id=${release.id} and a.withdrawn=0 and a.size>0
 left join release_assets b on b.release_id=t.release_id and b.name=a.name and b.withdrawn=0
 where b.id is null or a.size<>b.size or a.digest is null or a.digest is not b.digest
 union all select t.provider,t.previous,b.name,'移除' from targets t join release_assets b on b.release_id=t.release_id and b.withdrawn=0 where not exists(select 1 from release_assets a where a.release_id=${release.id} and a.withdrawn=0 and a.name=b.name)`);
    return ok({ release, files, changes: changes.filter((r) => isDownloadableAsset(r.name)) });
  },
});
