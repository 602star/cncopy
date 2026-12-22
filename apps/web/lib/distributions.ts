import { createDb } from '@cncopy/db';
import {
  availablePanLinks,
  findGithubRedirectUrl,
  findPanRedirect,
  listDistributionsForAssets,
  listPanDistributionsForProject,
  type DistributionSummary,
  type PanDistribution,
} from '@cncopy/services';
import {
  getDemoDistributionsForAssets,
  getDemoGithubRedirectUrl,
  isDemoProjectId,
} from './demo-site';
import { getPool } from './db';

/**
 * 下载渠道重定向解析(依据 V1_IMPLEMENTATION_PLAN.md §20)。
 * 查询逻辑在 @cncopy/db 内实现并带 project 作用域;此处只负责注入连接池。
 */

export async function getGithubRedirectUrl(
  projectId: number,
  assetId: number,
): Promise<string | null> {
  if (isDemoProjectId(projectId)) return getDemoGithubRedirectUrl(assetId);
  return findGithubRedirectUrl(createDb(getPool()), projectId, assetId);
}

export async function getPanRedirect(
  projectId: number,
  distributionId: number,
) {
  return findPanRedirect(createDb(getPool()), projectId, distributionId);
}

export async function getDistributionsForAssets(
  assetIds: number[],
): Promise<Map<number, DistributionSummary[]>> {
  const demoMap = getDemoDistributionsForAssets(assetIds);
  if (demoMap.size > 0 && demoMap.size === assetIds.length) return demoMap;
  const dbMap = await listDistributionsForAssets(createDb(getPool()), assetIds);
  for (const [k, v] of demoMap) dbMap.set(k, v);
  return dbMap;
}

/** 读取某项目的全部网盘(PAN)渠道(项目级),供下载页展示。 */
export async function getPanDistributionsForProject(
  projectId: number,
): Promise<PanDistribution[]> {
  if (isDemoProjectId(projectId)) return [];
  return availablePanLinks(await listPanDistributionsForProject(createDb(getPool()), projectId));
}

export interface AssetWithDistributions {
  id: number;
  name: string;
  size: number;
  content_type: string | null;
  /** SHA-256（来自 release_assets.digest，GitHub 同步写入；可能为空）。 */
  digest: string | null;
  distributions: DistributionSummary[];
}

/** 为资产列表附加各自的 Distribution(供 AssetList 展示渠道按钮)。 */
export async function attachDistributions(
  assets: Array<{
    id: number;
    name: string;
    size: number;
    content_type: string | null;
    digest: string | null;
  }>,
): Promise<AssetWithDistributions[]> {
  const map = await getDistributionsForAssets(assets.map((a) => a.id));
  return assets.map((a) => ({ ...a, distributions: map.get(a.id) ?? [] }));
}
