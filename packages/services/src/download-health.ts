import { lstatSync } from 'node:fs';
import path from 'node:path';
import { findRepoRoot } from '@cncopy/shared';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  type projects,
  releases,
  releaseAssets as assets,
  assetDistributions as channels,
  type Db,
} from '@cncopy/db';
import {
  isDownloadableAsset,
  parseLocalUrl,
  resolveGithubRedirectUrl,
  isSafeHttpUrl,
} from '@cncopy/shared';

type Verdict = 'ok' | 'dead' | 'unknown';
const checks = new Map<string, { status: Verdict; until: number }>();

// 只访问公开 GitHub Release 地址，不携带凭据、不跟随重定向、不获取文件内容。
export function officialAsset(url: string) {
  try {
    const u = new URL(url);
    return (
      u.origin === 'https://github.com' &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      /^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(u.pathname)
    );
  } catch {
    return false;
  }
}
export async function probeReleaseLinks(urls: Set<string>, request: typeof fetch = fetch) {
  const due = [...urls]
    .filter((url) => officialAsset(url) && (checks.get(url)?.until ?? 0) <= Date.now())
    .sort((a, b) => (checks.get(a)?.until ?? 0) - (checks.get(b)?.until ?? 0))
    .slice(0, 12);
  const probe = async (url: string) => {
    let status: Verdict = 'unknown';
    try {
      const res = await request(url, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(3500),
      });
      if (res.status === 404 || res.status === 410) status = 'dead';
      else if (res.ok || [301, 302, 303, 307, 308].includes(res.status)) status = 'ok';
    } catch {
      /* 临时网络异常不能视作版本已下架 */
    }
    if (status === 'unknown' && checks.get(url)?.status === 'dead') status = 'dead';
    checks.delete(url);
    checks.set(url, { status, until: Date.now() + (status === 'ok' ? 6 * 3600000 : 600000) });
    if (checks.size > 10000) checks.delete(checks.keys().next().value!);
  };
  for (let i = 0; i < due.length; i += 4) await Promise.all(due.slice(i, i + 4).map(probe));
  return due.length;
}
function localFileAvailable(project: number, file: string, size: number) {
  try {
    const base = path.resolve(
      findRepoRoot(process.cwd()),
      process.env.UPLOAD_ROOT?.trim() || 'data/uploads',
    );
    // 运行时挂载的上传目录，不属于 Next.js 独立构建产物。
    const location = path.join(/* turbopackIgnore: true */ base, String(project), file);
    const stat = lstatSync(/* turbopackIgnore: true */ location);
    return stat.isFile() && stat.size === size;
  } catch {
    return false;
  }
}

// 与下载页一致，稳定版优先，没有稳定版时使用最新预发布版。项目网盘无法证明具体版本有包。
export function preferredReleaseId(db: Db, project: number | typeof projects.id) {
  return db
    .select({ id: releases.id })
    .from(releases)
    .where(
      and(
        eq(releases.project_id, project),
        eq(releases.draft, false),
        inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
      ),
    )
    .orderBy(asc(releases.prerelease), desc(releases.published_at), desc(releases.id))
    .limit(1);
}

export function preferredDownloadRelease(db: Db, project: number) {
  return db
    .select({ id: releases.id, tag: releases.tag, prerelease: releases.prerelease })
    .from(releases)
    .where(eq(releases.id, preferredReleaseId(db, project)))
    .get();
}

export function downloadHealth(
  db: Db,
  project: number,
  visibility: string,
  gateway: boolean,
  queue?: Set<string>,
) {
  const release = preferredDownloadRelease(db, project);
  if (!release) return { ok: false, detail: '暂无公开版本' };
  const rows = db
    .select({
      id: assets.id,
      name: assets.name,
      size: assets.size,
      url: assets.browser_download_url,
      type: channels.type,
      status: channels.status,
      link: channels.url,
    })
    .from(assets)
    .leftJoin(channels, eq(channels.asset_id, assets.id))
    .where(and(eq(assets.project_id, project), eq(assets.release_id, release.id)))
    .all();
  const files = new Set<number>(),
    ready = new Set<number>();
  const problems = new Set<string>();
  let official = false,
    direct = false;
  for (const row of rows) {
    if (!isDownloadableAsset(row.name)) continue;
    files.add(row.id);
    if (row.size <= 0) {
      problems.add('文件为空');
      continue;
    }
    const publicUrl = visibility === 'PUBLIC' && row.status !== 'AUTH_REQUIRED';
    const dead = (url: string | null) => {
      if (!publicUrl || !url || !officialAsset(url)) return false;
      queue?.add(url);
      if (checks.get(url)?.status !== 'dead') return false;
      problems.add('GitHub 返回 404 或 410');
      return true;
    };
    const url = resolveGithubRedirectUrl({
      browserDownloadUrl: row.url,
      githubDistributionUrl: row.link,
    });
    if (
      row.type === 'GITHUB' &&
      visibility !== 'DISABLED' &&
      (row.status === 'READY' || row.status === 'AUTH_REQUIRED') &&
      url &&
      !dead(url)
    ) {
      ready.add(row.id);
      official = true;
    }
    const local = parseLocalUrl(row.url);
    const source = local
      ? local.projectId === project && localFileAvailable(project, local.fileName, row.size)
      : isSafeHttpUrl(row.url) && !dead(row.url);
    if (local && !source) problems.add('上传文件缺失或大小不符');
    if (gateway && source) {
      ready.add(row.id);
      direct = true;
    }
  }
  const via = [official ? 'GitHub' : '', direct ? '高速直链' : ''].filter(Boolean).join('、');
  return {
    ok: problems.size === 0 && files.size > 0 && ready.size === files.size,
    detail:
      release.tag +
      ' · ' +
      (!files.size
        ? '缺少安装包'
        : ready.size +
          '/' +
          files.size +
          ' 个文件有可用渠道' +
          (via ? '（' + via + '）' : '，请检查分发配置和网关')) +
      [...problems].map((issue) => ' · ' + issue).join(''),
  };
}
