import { NextResponse } from 'next/server';
import { and, assetDistributions, createDb, eq, releaseAssets } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { LocalDiskBlobStore } from '@/lib/blob-store';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string; assetId: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * DELETE /api/releases/[id]/assets/[assetId]
 * 删除手动上传的资产：仅限 github_asset_id 为 NULL（即 source=MANUAL 版本的资产）。
 * 同时删除 release_assets / asset_distributions 行与磁盘文件。
 */
export async function DELETE(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id, assetId } = await params;
  const releaseId = Number(id);
  const assetIdNum = Number(assetId);
  if (!Number.isInteger(releaseId) || releaseId <= 0 || !Number.isInteger(assetIdNum) || assetIdNum <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const asset = (await db
    .select()
    .from(releaseAssets)
    .where(and(eq(releaseAssets.id, assetIdNum), eq(releaseAssets.release_id, releaseId)))
    .limit(1))[0];

  if (!asset) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  if (asset.github_asset_id !== null) {
    return NextResponse.json(
      { error: 'not_manual_asset', message: '仅手动上传的资产可删除' },
      { status: 400 },
    );
  }

  await db.delete(assetDistributions).where(eq(assetDistributions.asset_id, assetIdNum));
  await db.delete(releaseAssets).where(eq(releaseAssets.id, assetIdNum));

  const store = new LocalDiskBlobStore();
  await store.remove(asset.browser_download_url);

  await writeAudit({
    action: 'release.delete_asset',
    entity_type: 'release',
    entity_id: releaseId,
    before: { asset_id: assetIdNum, name: asset.name },
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}
