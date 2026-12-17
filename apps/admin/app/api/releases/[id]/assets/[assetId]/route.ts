import { recheckRelease } from '@/lib/fleet';
import { panUploads, reconcilePublication, and, assetDistributions, eq, releaseAssets } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { badRequest, defineParamApi, err, notFound, ok } from '@/lib/api';
import { LocalDiskBlobStore } from '@/lib/blob-store';

export const runtime = 'nodejs';

/**
 * DELETE /api/releases/[id]/assets/[assetId]
 * 删除手动上传的资产：仅限 github_asset_id 为 NULL（即 source=MANUAL 版本的资产）。
 * 同时删除 release_assets / asset_distributions 行与磁盘文件。
 */
export const DELETE = defineParamApi<{ id: string; assetId: string }>({
  handler: async ({ db, ip }, { id, assetId }) => {
    const releaseId = Number(id);
    const assetIdNum = Number(assetId);
    if (
      !Number.isInteger(releaseId) ||
      releaseId <= 0 ||
      !Number.isInteger(assetIdNum) ||
      assetIdNum <= 0
    ) {
      return badRequest('invalid_id');
    }

    const asset = (
      await db
        .select()
        .from(releaseAssets)
        .where(and(eq(releaseAssets.id, assetIdNum), eq(releaseAssets.release_id, releaseId)))
        .limit(1)
    )[0];

    if (!asset) return notFound();

    if (asset.github_asset_id !== null) {
      return err('not_manual_asset', 400, { message: '仅手动上传的资产可删除' });
    }

    db.transaction(
      (tx) => {
        tx.delete(assetDistributions).where(eq(assetDistributions.asset_id, assetIdNum)).run();
        tx.delete(releaseAssets).where(eq(releaseAssets.id, assetIdNum)).run();
        tx.delete(panUploads).where(eq(panUploads.release_id, releaseId)).run();
        reconcilePublication(tx, releaseId);
      },
      { behavior: 'immediate' },
    );

    const store = new LocalDiskBlobStore();
    await store.remove(asset.browser_download_url);

    await writeAudit({
      action: 'release.delete_asset',
      entity_type: 'release',
      entity_id: releaseId,
      before: { asset_id: assetIdNum, name: asset.name },
      ip,
    });

    await recheckRelease(db, asset.project_id);
    return ok({ ok: true });
  },
});
