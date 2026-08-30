import type { ReleaseStatus } from '@cncopy/shared';

/**
 * GitHub Release 元数据同步的纯逻辑(依据 V1_IMPLEMENTATION_PLAN.md §18)。
 * 绝不触碰 Release 二进制,只处理元数据与状态机。
 */

export interface IncomingAsset {
  github_asset_id: number;
  name: string;
  size: number;
  content_type: string | null;
  digest: string | null;
  browser_download_url: string;
}

export interface IncomingRelease {
  github_release_id: number;
  tag: string;
  name: string | null;
  body: string | null;
  published_at: Date | null;
  draft: boolean;
  prerelease: boolean;
  assets: IncomingAsset[];
}

export interface ExistingRelease {
  /** github_release_id 为 null 表示手动上传版本，不属于 GitHub 同步状态机。 */
  github_release_id: number | null;
  status: ReleaseStatus;
}

/** draft → DRAFT;prerelease → PRERELEASE;否则 ACTIVE(§18.7)。 */
export function computeReleaseStatus(r: { draft: boolean; prerelease: boolean }): ReleaseStatus {
  if (r.draft) return 'DRAFT';
  if (r.prerelease) return 'PRERELEASE';
  return 'ACTIVE';
}

export interface SyncPlan {
  /** 本次可见的 release(需 upsert,状态由 computeReleaseStatus 计算)。 */
  upserts: IncomingRelease[];
  /** 本次缺失且原为 ACTIVE/PRERELEASE → 标记 SUSPECTED_REMOVED(一次缺失)。 */
  suspectIds: number[];
  /** 本次仍缺失且原为 SUSPECTED_REMOVED → 确认 REMOVED(快速确认后)。 */
  removeIds: number[];
}

export function planSync(existing: ExistingRelease[], incoming: IncomingRelease[]): SyncPlan {
  const incomingIds = new Set(incoming.map((r) => r.github_release_id));
  const suspectIds: number[] = [];
  const removeIds: number[] = [];

  for (const ex of existing) {
    if (ex.github_release_id === null) continue; // 手动版本不参与 GitHub removal 状态机
    if (incomingIds.has(ex.github_release_id)) continue; // 仍可见,由 upsert 恢复
    if (ex.status === 'ACTIVE' || ex.status === 'PRERELEASE') {
      suspectIds.push(ex.github_release_id);
    } else if (ex.status === 'SUSPECTED_REMOVED') {
      removeIds.push(ex.github_release_id);
    }
    // REMOVED / ARCHIVED / DRAFT 缺失不做进一步状态推进(避免误删)。
  }

  return { upserts: incoming, suspectIds, removeIds };
}
