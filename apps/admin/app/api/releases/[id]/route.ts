import { Readable } from 'node:stream';
import path from 'node:path';
import { asc, assetDistributions, eq, releaseAssets, releases } from '@cncopy/db';
import { DistributionType, ReleaseSource, RELEASE_STATUS_VALUES } from '@cncopy/shared';
import { writeAudit } from '@/lib/audit';
import { LocalDiskBlobStore, UploadTooLargeError } from '@/lib/blob-store';
import { created, defineIdApi, err, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** 单文件上传上限，默认 5 GiB，可经 UPLOAD_MAX_BYTES 覆盖。 */
function uploadMaxBytes(): number {
  const raw = process.env.UPLOAD_MAX_BYTES;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 5 * 1024 * 1024 * 1024;
}

/** GET — Release 详情 + 资产列表(含渠道分布)。 */
export const GET = defineIdApi({
  positive: true,
  handler: async ({ db }, id) => {
    const rows = await db.select().from(releases).where(eq(releases.id, id)).limit(1);
    const release = rows[0];
    if (!release) return notFound();

    const assets = await db
      .select()
      .from(releaseAssets)
      .where(eq(releaseAssets.release_id, id))
      .orderBy(asc(releaseAssets.name));

    return ok({ release, assets });
  },
});

/** PATCH — 变更 Release 状态(如归档 ARCHIVED / 恢复 ACTIVE)。 */
export const PATCH = defineIdApi({
  positive: true,
  handler: async ({ db, request, ip }, id) => {
    const body = await request.json().catch(() => null);
    const status = (body as { status?: unknown } | null)?.status;
    if (typeof status !== 'string' || !(RELEASE_STATUS_VALUES as string[]).includes(status)) {
      return err('validation_failed', 400, { message: 'status 不合法' });
    }

    const existing = await db.select().from(releases).where(eq(releases.id, id)).limit(1);
    const before = existing[0];
    if (!before) return notFound();

    const updated = await db
      .update(releases)
      .set({ status: status as typeof before.status, updated_at: new Date() })
      .where(eq(releases.id, id))
      .returning();

    const after = updated[0];
    if (!after) return notFound();

    await writeAudit({
      action: 'release.update_status',
      entity_type: 'release',
      entity_id: id,
      before: { status: before.status },
      after: { status: after.status },
      ip,
    });

    return ok(after);
  },
});

/**
 * POST — 手动上传单个资产（raw 二进制流，非 multipart）。
 * 请求头：Content-Type 传真实类型；X-File-Name 传 URL 编码的原文件名。
 * 仅对 source=MANUAL 的 release 开放。
 */
export const POST = defineIdApi({
  positive: true,
  handler: async ({ db, request, ip }, id) => {
    const rawName = request.headers.get('x-file-name');
    if (!rawName) return err('missing_file_name', 400);

    let originalName: string;
    try {
      originalName = decodeURIComponent(rawName);
    } catch {
      return err('invalid_file_name', 400);
    }
    originalName = path.basename(originalName.replace(/\\/g, '/'));
    if (!originalName) return err('invalid_file_name', 400);

    const contentType = request.headers.get('content-type');
    if (!request.body) return err('empty_body', 400);

    const release = (await db.select().from(releases).where(eq(releases.id, id)).limit(1))[0];
    if (!release) return notFound();
    if (release.source !== ReleaseSource.MANUAL) {
      return err('not_manual_release', 400, { message: '仅手动版本支持上传资产' });
    }

    const store = new LocalDiskBlobStore();
    let blob;
    try {
      blob = await store.putStream({
        projectId: release.project_id,
        originalName,
        contentType,
        stream: Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]),
        maxBytes: uploadMaxBytes(),
      });
    } catch (err2) {
      if (err2 instanceof UploadTooLargeError) {
        return err('too_large', 413, { message: `文件超过 ${err2.maxBytes} 字节上限` });
      }
      throw err2;
    }

    const assetRows = await db
      .insert(releaseAssets)
      .values({
        release_id: id,
        project_id: release.project_id,
        github_asset_id: null,
        name: originalName,
        size: blob.size,
        content_type: blob.contentType,
        digest: blob.digest,
        browser_download_url: blob.localUrl,
      })
      .returning();
    const asset = assetRows[0];
    if (!asset) {
      // 落库失败则回滚已写入的文件，保持「先文件后 DB、失败回滚」语义。
      await store.remove(blob.localUrl);
      return err('create_asset_failed', 500);
    }

    await db.insert(assetDistributions).values({
      asset_id: asset.id,
      type: DistributionType.UPLOAD,
      provider: 'NONE',
      url: blob.localUrl,
      status: 'READY',
      sort_order: 0,
    });

    await writeAudit({
      action: 'release.upload_asset',
      entity_type: 'release',
      entity_id: id,
      after: { asset_id: asset.id, name: asset.name, size: asset.size, digest: asset.digest },
      ip,
    });

    return created(asset);
  },
});
