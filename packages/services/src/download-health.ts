import { lstatSync } from 'node:fs';
import path from 'node:path';
import { findRepoRoot } from '@cncopy/shared';
import {
  and,
  alias,
  sql,
  releaseChecks,
  asc,
  desc,
  eq,
  inArray,
  projects,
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
const upstreamChecks = alias(releaseChecks, 'upstream_checks');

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
// 单轮上限 40，按默认 5 分钟一轮可覆盖 2880 次 / 6h。租约防止手动和定时重复检查。
export async function probeReleaseLinks(
  db: Db,
  urls: Set<string>,
  request: typeof fetch = fetch,
  limit = 40,
) {
  const now = Date.now();
  const candidates = [...urls].filter(officialAsset);
  if (!candidates.length) return 0;
  const checks = new Map<string, typeof releaseChecks.$inferSelect>();
  for (let i = 0; i < candidates.length; i += 500) {
    for (const row of db
      .select()
      .from(releaseChecks)
      .where(inArray(releaseChecks.url, candidates.slice(i, i + 500)))
      .all())
      checks.set(row.url, row);
  }
  const due = candidates.filter((u) => {
    const r = checks.get(u);
    return !r || (r.next_at <= now && (r.lease_until ?? 0) <= now);
  });
  const fresh = due.filter((u) => !checks.get(u)?.checked_at);
  const old = due
    .filter((u) => checks.get(u)?.checked_at)
    .sort((a, b) => checks.get(a)!.checked_at - checks.get(b)!.checked_at);
  const reserve = Math.ceil(limit / 2);
  const lease = now + 90000;
  const selected = [...fresh.slice(0, reserve), ...old, ...fresh.slice(reserve)].slice(0, limit);
  const claimed = db.transaction(
    (tx) =>
      selected.filter(
        (url) =>
          tx
            .insert(releaseChecks)
            .values({ url, status: 'unknown', checked_at: 0, next_at: 0, lease_until: lease })
            .onConflictDoUpdate({
              target: releaseChecks.url,
              set: { lease_until: lease },
              setWhere: sql`next_at<=${now} AND coalesce(lease_until,0)<=${now}`,
            })
            .run().changes === 1,
      ),
    { behavior: 'immediate' },
  );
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
    const checked = Date.now();
    db.update(releaseChecks)
      .set({
        status,
        checked_at: checked,
        retries: status === 'ok' ? 0 : sql`retries+1`,
        ...(status === 'ok' ? { last_ok: checked } : {}),
        next_at:
          checked +
          (status === 'ok' ? 21600000 : 600000 * 2 ** Math.min(4, checks.get(url)?.retries ?? 0)),
        lease_until: null,
      })
      .where(and(eq(releaseChecks.url, url), eq(releaseChecks.lease_until, lease)))
      .run();
  };
  for (let i = 0; i < claimed.length; i += 4) await Promise.all(claimed.slice(i, i + 4).map(probe));
  return claimed.length;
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
  if (!release) return { ok: false, detail: '暂无公开版本', unverified: 0 };
  return evaluateDownload(project, visibility, gateway, release, filesFor(db, [release.id]), queue);
}

function filesFor(db: Db, ids: number[]) {
  const rows = db
    .select({
      project: assets.project_id,
      rid: assets.release_id,
      id: assets.id,
      name: assets.name,
      size: assets.size,
      url: assets.browser_download_url,
      type: channels.type,
      status: channels.status,
      link: channels.url,
      check: releaseChecks.status,
      sourceCheck: upstreamChecks.status,
    })
    .from(assets)
    .leftJoin(channels, eq(channels.asset_id, assets.id))
    .leftJoin(releaseChecks, eq(releaseChecks.url, channels.url))
    .leftJoin(upstreamChecks, eq(upstreamChecks.url, assets.browser_download_url))
    .where(and(eq(assets.withdrawn, false), inArray(assets.release_id, ids)))
    .all();
  return rows;
}
export function downloadMatrix(db: Db, projectId?: number) {
  const latest = db
    .select({ id: releases.id, tag: releases.tag, project: projects.id })
    .from(projects)
    .innerJoin(releases, eq(releases.id, preferredReleaseId(db, projects.id)))
    .where(and(eq(projects.status, 'ACTIVE'), projectId === undefined ? undefined : eq(projects.id, projectId)))
    .all();
  const versions = new Map(latest.map((r) => [r.project, r]));
  const grouped = new Map<number, ReturnType<typeof filesFor>>();
  for (let i = 0; i < latest.length; i += 500) {
    for (const row of filesFor(
      db,
      latest.slice(i, i + 500).map((r) => r.id),
    )) {
      let group = grouped.get(row.project);
      if (!group) grouped.set(row.project, (group = []));
      group.push(row);
    }
  }
  return (project: number, visibility: string, gateway: boolean, queue?: Set<string>) => {
    const version = versions.get(project);
    return version
      ? evaluateDownload(project, visibility, gateway, version, grouped.get(project) ?? [], queue)
      : { ok: false, detail: '暂无公开版本', missingFiles:false, unpublished:true };
  };
}
function evaluateDownload(
  project: number,
  visibility: string,
  gateway: boolean,
  release: { tag: string },
  rows: ReturnType<typeof filesFor>,
  queue?: Set<string>,
) {
  const files = new Set<number>(),
    ready = new Set<number>();
  const pending = new Set<string>();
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
      const status = url === row.url ? row.sourceCheck : row.check;
      if (!status || status === 'unknown') pending.add(url);
      if (status !== 'dead') return false;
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
    missingFiles: !files.size,
    unpublished: false,
    ok: problems.size === 0 && files.size > 0 && ready.size === files.size,
    unverified: pending.size,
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
      (pending.size ? ' · ' + pending.size + ' 条链接尚未确认' : '') +
      [...problems].map((issue) => ' · ' + issue).join(''),
  };
}
