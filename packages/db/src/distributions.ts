import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  isShowablePan,
  resolveGithubRedirectUrl,
  resolvePanRedirectUrl,
  type DistributionStatus,
  type DistributionType,
  type PanProvider,
} from '@cncopy/shared';
import type { Db } from './client';
import { assetDistributions, releaseAssets } from './schema';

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
 * 调用方自行用 isShowablePan 过滤「就绪/需授权」后再展示。
 */
export async function listPanDistributionsForProject(
  db: Db,
  projectId: number,
): Promise<PanDistribution[]> {
  const rows = await db
    .select()
    .from(assetDistributions)
    .where(
      and(
        eq(assetDistributions.project_id, projectId),
        eq(assetDistributions.type, 'PAN'),
      ),
    )
    .orderBy(asc(assetDistributions.sort_order), asc(assetDistributions.id));

  return rows.map((d) => ({
    id: d.id,
    projectId: d.project_id ?? projectId,
    provider: d.provider,
    url: d.url,
    accessCode: d.access_code,
    status: d.status,
    sortOrder: d.sort_order,
  }));
}

/**
 * 解析 GitHub 官方渠道重定向目标(按 project 作用域)。
 * 返回安全的 http/https URL;资产不属于该项目、或 url 不安全时返回 null。
 */
export async function findGithubRedirectUrl(
  db: Db,
  projectId: number,
  assetId: number,
): Promise<string | null> {
  const assets = await db
    .select()
    .from(releaseAssets)
    .where(and(eq(releaseAssets.id, assetId), eq(releaseAssets.project_id, projectId)))
    .limit(1);
  const asset = assets[0];
  if (!asset) return null;

  const distributions = await db
    .select()
    .from(assetDistributions)
    .where(and(eq(assetDistributions.asset_id, assetId), eq(assetDistributions.type, 'GITHUB')))
    .limit(1);

  return resolveGithubRedirectUrl({
    browserDownloadUrl: asset.browser_download_url,
    githubDistributionUrl: distributions[0]?.url ?? null,
  });
}

/**
 * 解析 PAN 网盘渠道重定向目标(按 project 作用域)。
 * 只有 type=PAN、status=READY/AUTH_REQUIRED、url 安全,且属于该项目时才返回。
 * 返回 assetId 可能为 null(项目级网盘不绑定具体资产);provider 供统计区分具体网盘。
 */
export async function findPanRedirect(
  db: Db,
  projectId: number,
  distributionId: number,
): Promise<{ url: string; assetId: number | null; provider: PanProvider } | null> {
  const distributions = await db
    .select()
    .from(assetDistributions)
    .where(eq(assetDistributions.id, distributionId))
    .limit(1);
  const distribution = distributions[0];
  if (!distribution) return null;
  if (!isShowablePan(distribution)) return null;

  // 租户隔离:PAN 渠道直接归属 project_id。
  if (distribution.project_id !== projectId) return null;

  const url = resolvePanRedirectUrl({
    type: distribution.type,
    status: distribution.status,
    url: distribution.url,
  });
  if (!url) return null;

  return { url, assetId: distribution.asset_id, provider: distribution.provider };
}
