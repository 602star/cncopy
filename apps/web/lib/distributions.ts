import { createDb } from '@cncopy/db';
import {
  findGithubRedirectUrl,
  findPanRedirect,
  listDistributionsForAssets,
  listPanDistributionsForProject,
  type DistributionSummary,
  type PanDistribution,
} from '@cncopy/services';
import type { PanProvider } from '@cncopy/shared';
import { getPool } from './db';

/**
 * 下载渠道重定向解析(依据 V1_IMPLEMENTATION_PLAN.md §20)。
 * 查询逻辑在 @cncopy/db 内实现并带 project 作用域;此处只负责注入连接池。
 */

export async function getGithubRedirectUrl(
  projectId: number,
  assetId: number,
): Promise<string | null> {
  return findGithubRedirectUrl(createDb(getPool()), projectId, assetId);
}

export async function getPanRedirect(
  projectId: number,
  distributionId: number,
): Promise<{ url: string; assetId: number | null; provider: PanProvider } | null> {
  return findPanRedirect(createDb(getPool()), projectId, distributionId);
}

export async function getDistributionsForAssets(
  assetIds: number[],
): Promise<Map<number, DistributionSummary[]>> {
  return listDistributionsForAssets(createDb(getPool()), assetIds);
}

/** 读取某项目的全部网盘(PAN)渠道(项目级),供下载页展示。 */
export async function getPanDistributionsForProject(
  projectId: number,
): Promise<PanDistribution[]> {
  return listPanDistributionsForProject(createDb(getPool()), projectId);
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
