import { and, asc, eq, inArray, type Db } from '@cncopy/db';
import {
  PAN_PROVIDER_LABELS,
  resolveGithubRedirectUrl,
  resolvePanRedirectUrl,
  type DistributionStatus,
  type DistributionType,
  type PanProvider,
} from '@cncopy/shared';
import { assetDistributions, releaseAssets, releases, projects, panUploads } from '@cncopy/db';

/**
 * Distribution 读取与重定向解析(依据 V1_IMPLEMENTATION_PLAN.md §20)。
 *
 * 所有重定向解析 MUST 显式携带 project_id,防止跨租户访问。
 */

export interface DistributionSummary {
  id: number;
  assetId: number | null;
  type: DistributionType;
  provider: PanProvider;
  url: string | null;
  accessCode: string | null;
  status: DistributionStatus;
  sortOrder: number;
}

/** 项目级网盘(PAN)渠道摘要,供前台下载页展示。 */
export interface PanDistribution {
  id: number;
  projectId: number;
  confirmedRelease?: { id: number; tag: string };
  health: typeof assetDistributions.$inferSelect.pan_health;
  provider: PanProvider;
  url: string | null;
  accessCode: string | null;
  status: DistributionStatus;
  sortOrder: number;
}

function toSummary(d: typeof assetDistributions.$inferSelect): DistributionSummary {
  return {
    id: d.id,
    assetId: d.asset_id,
    type: d.type,
    provider: d.provider,
    url: d.url,
    accessCode: d.access_code,
    status: d.status,
    sortOrder: d.sort_order,
  };
}

/**
 * 按资产批量读取 Distribution(供页面展示)。
 * 资产 id 由调用方先行按 project 作用域过滤,因此此处不重复限定 project_id。
 */
export async function listDistributionsForAssets(
  db: Db,
  assetIds: number[],
): Promise<Map<number, DistributionSummary[]>> {
  const result = new Map<number, DistributionSummary[]>();
  if (assetIds.length === 0) return result;

  const rows = await db
    .select()
    .from(assetDistributions)
    .where(inArray(assetDistributions.asset_id, assetIds))
    .orderBy(asc(assetDistributions.sort_order), asc(assetDistributions.id));

  for (const row of rows) {
    // 仅统计挂在资产上的渠道(GITHUB/DIRECT 等);项目级 PAN 的 asset_id 为 null,不在此列。
    if (row.asset_id == null) continue;
    const list = result.get(row.asset_id) ?? [];
    list.push(toSummary(row));
    result.set(row.asset_id, list);
  }
  return result;
}

/**
 * 按项目读取全部网盘(PAN)分发渠道(项目级)。
 * 展示及自动切换前用 availablePanLinks 过滤。
 */
export async function listPanDistributionsForProject(
  db: Db,
  projectId: number,
): Promise<PanDistribution[]> {
  const rows = await db
    .select()
    .from(assetDistributions)
    .where(and(eq(assetDistributions.project_id, projectId), eq(assetDistributions.type, 'PAN')))
    .orderBy(asc(assetDistributions.sort_order), asc(assetDistributions.id));

  const versions = new Map(
    db
      .select({ distribution: panUploads.distribution_id, id: releases.id, tag: releases.tag })
      .from(panUploads)
      .innerJoin(releases, eq(releases.id, panUploads.release_id))
      .where(
        and(
          eq(releases.project_id, projectId),
          eq(releases.draft, false),
          inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
        ),
      )
      .all()
      .map((r) => [r.distribution, { id: r.id, tag: r.tag }]),
  );
  return rows.map((d) => ({
    id: d.id,
    confirmedRelease: versions.get(d.id),
    projectId: d.project_id ?? projectId,
    health: d.pan_health,
    provider: d.provider,
    url: d.url,
    accessCode: d.access_code,
    status: d.status,
    sortOrder: d.sort_order,
  }));
}

/** 排除失效和人工停用渠道，优先免授权、已确认可访问的网盘，再按管理员顺序选择。 */
export function availablePanLinks(rows: PanDistribution[]) {
  const priority = (d: PanDistribution) =>
    (d.status === 'AUTH_REQUIRED' ? 4 : 0) +
    (d.health === 'healthy' ? 0 : d.health === 'unknown' ? 2 : 1);
  return rows
    .filter(
      (d) =>
        d.health !== 'dead' &&
        resolvePanRedirectUrl({
          type: 'PAN',
          status: d.status,
          url: d.url,
        }),
    )
    .sort((a, b) => priority(a) - priority(b) || a.sortOrder - b.sortOrder || a.id - b.id);
}

async function githubChannel(db: Db, projectId: number, assetId: number) {
  const row = db
    .select({
      url: assetDistributions.url,
      status: assetDistributions.status,
      download: releaseAssets.browser_download_url,
      visibility: projects.github_visibility,
    })
    .from(releaseAssets)
    .innerJoin(releases, eq(releases.id, releaseAssets.release_id))
    .innerJoin(projects, eq(projects.id, releaseAssets.project_id))
    .leftJoin(
      assetDistributions,
      and(eq(assetDistributions.asset_id, releaseAssets.id), eq(assetDistributions.type, 'GITHUB')),
    )
    .where(
      and(
        eq(releaseAssets.withdrawn, false),
        eq(releaseAssets.id, assetId),
        eq(releaseAssets.project_id, projectId),
        eq(releases.project_id, projectId),
        eq(releases.draft, false),
        inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
      ),
    )
    .get();
  if (!row) return undefined;
  if (
    row.visibility === 'DISABLED' ||
    (row.status && !['READY', 'AUTH_REQUIRED'].includes(row.status))
  )
    return null;
  const url = resolveGithubRedirectUrl({
    browserDownloadUrl: row.download,
    githubDistributionUrl: row.url,
  });
  if (!url) return null;
  return { url, auth: row.visibility === 'AUTH_REQUIRED' || row.status === 'AUTH_REQUIRED' };
}

export async function findGithubRedirectUrl(db: Db, projectId: number, assetId: number) {
  return (await githubChannel(db, projectId, assetId))?.url ?? null;
}

// 旧分享链接只允许在已确认失效时切换。同项目外的 ID、停用、待上传和非法地址一律拒绝。
export async function findPanRedirect(db: Db, projectId: number, distributionId: number) {
  const rows = await listPanDistributionsForProject(db, projectId);
  const selected = rows.find((d) => d.id === distributionId);
  if (!selected || selected.status === 'DISABLED' || selected.status === 'PENDING') return null;
  const fallback = selected.health === 'dead' || selected.status === 'INVALID';
  const target = fallback
    ? availablePanLinks(rows).find((d) => d.url !== selected.url)
    : availablePanLinks([selected])[0];
  if (!target?.url) return null;
  return {
    url: target.url,
    assetId: null,
    provider: target.provider,
    // 备用渠道有提取码时先回到本站展示正确的码，避免拿原渠道的码去解锁。
    confirmId:
      fallback &&
      (!selected.confirmedRelease ||
        selected.confirmedRelease.id !== target.confirmedRelease?.id ||
        target.health !== 'healthy' ||
        target.accessCode ||
        target.status === 'AUTH_REQUIRED')
        ? target.id
        : null,
  };
}

export interface DownloadAlternative {
  channel: 'github' | 'pan';
  id: number;
  label: string;
  accessCode: string | null;
  automatic: boolean;
}

/** 状态接口只返回本站路由所需 ID，跳转时再次校验归属和可用性。 */
export async function downloadAlternatives(
  db: Db,
  projectId: number,
  assetId: number,
): Promise<DownloadAlternative[]> {
  const choices: DownloadAlternative[] = [];
  const github = await githubChannel(db, projectId, assetId);
  if (github === undefined) return [];
  if (github)
    choices.push({
      channel: 'github',
      id: assetId,
      label: github.auth ? 'GitHub 官方下载（需授权）' : 'GitHub 官方下载',
      accessCode: null,
      automatic: !github.auth && new URL(github.url).origin === 'https://github.com',
    });
  const confirmed = new Set(
    db
      .select({ id: panUploads.distribution_id })
      .from(panUploads)
      .innerJoin(releaseAssets, eq(releaseAssets.release_id, panUploads.release_id))
      .where(
        and(
          eq(releaseAssets.id, assetId),
          eq(releaseAssets.project_id, projectId),
          eq(releaseAssets.withdrawn, false),
        ),
      )
      .all()
      .map((row) => row.id),
  );
  for (const pan of availablePanLinks(await listPanDistributionsForProject(db, projectId))) {
    choices.push({
      channel: 'pan',
      id: pan.id,
      label:
        (PAN_PROVIDER_LABELS[pan.provider] ?? '网盘') +
        (pan.status === 'AUTH_REQUIRED' ? '（需授权）' : ''),
      accessCode: pan.accessCode,
      automatic:
        confirmed.has(pan.id) &&
        pan.status === 'READY' &&
        !pan.accessCode &&
        pan.health === 'healthy',
    });
  }
  return choices;
}
