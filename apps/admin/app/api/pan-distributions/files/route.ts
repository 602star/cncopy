import {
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
      .where(and(eq(assets.project_id, id), eq(assets.release_id, release.id)))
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
    return ok({ release, files });
  },
});
