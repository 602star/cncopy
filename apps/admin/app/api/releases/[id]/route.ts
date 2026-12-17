import { Readable } from 'node:stream';
import path from 'node:path';
import {
  releaseReady,
  reconcilePublication,
  and,
  asc,
  assetDistributions,
  eq,
  releaseAssets,
  releases,
} from '@cncopy/db';
import { DistributionType, ReleaseSource } from '@cncopy/shared';
import { z } from 'zod';
import { writeAuditInTransaction, writeAudit } from '@/lib/audit';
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
      .where(and(eq(releaseAssets.release_id, id), eq(releaseAssets.withdrawn, false)))
      .orderBy(asc(releaseAssets.name));

    return ok({ release, assets });
  },
});

export const PATCH = defineIdApi({
  positive: true,
  body: z.union([
    z
      .object({
        status: z.enum(['ACTIVE', 'ARCHIVED', 'DRAFT']),
        scheduled_at: z.string().datetime({ offset: true }).optional(),
        expected: z.string().optional(),
      })
      .strict(),
    z.object({ issue_note: z.string().trim().max(500) }).strict(),
  ]),
  handler: ({ db, ip }, id, body) =>
    db.transaction(
      (tx) => {
        const row = tx.select().from(releases).where(eq(releases.id, id)).get();
        if (!row) return notFound();
        const now = new Date();
        let patch: Partial<typeof releases.$inferInsert>;
        if ('issue_note' in body) patch = { issue_note: body.issue_note || null };
        else {
          if (body.expected && body.expected !== row.status)
            return err('changed', 409, { message: '版本状态已变化，请刷新' });
          if (
            body.status !== 'ARCHIVED' &&
            (row.upstream_missing ||
              row.draft ||
              ['REMOVED', 'SUSPECTED_REMOVED'].includes(row.status))
          )
            return err('missing', 409, { message: '上游版本不可用' });
          if (body.status === 'ACTIVE' && !releaseReady(tx, row.project_id, id))
            return err('assets_missing', 409, {
              message: '缺少可分发安装包，请核对必需平台和下载渠道',
            });
          const scheduled_at = body.scheduled_at ? new Date(body.scheduled_at) : null;
          if (scheduled_at && (body.status !== 'DRAFT' || +scheduled_at <= +now))
            return err('invalid_time', 400, { message: '请选择未来的发布时间' });
          patch = {
            status: body.status === 'ACTIVE' && row.prerelease ? 'PRERELEASE' : body.status,
            scheduled_at,
            awaiting_assets: false,
            ...(body.status === 'ACTIVE' && row.status === 'DRAFT' ? { visible_since: now } : {}),
          };
        }
        const after = tx
          .update(releases)
          .set({ ...patch, updated_at: now })
          .where(eq(releases.id, id))
          .returning()
          .get();
        writeAuditInTransaction(tx, {
          action: 'issue_note' in body ? 'release.issue' : 'release.update_status',
          entity_type: 'release',
          entity_id: id,
          before: {
            status: row.status,
            scheduled_at: row.scheduled_at,
            issue_note: row.issue_note,
          },
          after: patch,
          ip,
        });
        return ok(after);
      },
      { behavior: 'immediate' },
    ),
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

    let asset;
    try {
      asset = db.transaction(
        (tx) => {
          const asset = tx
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
            .returning()
            .get();
          tx.insert(assetDistributions)
            .values({
              asset_id: asset.id,
              type: DistributionType.UPLOAD,
              provider: 'NONE',
              url: blob.localUrl,
              status: 'READY',
              sort_order: 0,
            })
            .run();

          reconcilePublication(tx, id);
          return asset;
        },
        { behavior: 'immediate' },
      );
    } catch (error) {
      await store.remove(blob.localUrl);
      throw error;
    }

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
