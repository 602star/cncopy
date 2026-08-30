import { NextResponse } from 'next/server';
import { Readable } from 'node:stream';
import path from 'node:path';
import {
  asc,
  assetDistributions,
  createDb,
  eq,
  releaseAssets,
  releases,
} from '@cncopy/db';
import { DistributionType, ReleaseSource } from '@cncopy/shared';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { LocalDiskBlobStore, UploadTooLargeError } from '@/lib/blob-store';
import { RELEASE_STATUS_VALUES } from '@cncopy/shared';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 单文件上传上限，默认 5 GiB，可经 UPLOAD_MAX_BYTES 覆盖。 */
function uploadMaxBytes(): number {
  const raw = process.env.UPLOAD_MAX_BYTES;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 5 * 1024 * 1024 * 1024;
}

/** GET — Release 详情 + 资产列表(含渠道分布)。 */
export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const rows = await db.select().from(releases).where(eq(releases.id, releaseId)).limit(1);
  const release = rows[0];
  if (!release) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const assets = await db
    .select()
    .from(releaseAssets)
    .where(eq(releaseAssets.release_id, releaseId))
    .orderBy(asc(releaseAssets.name));

  return NextResponse.json({ release, assets });
}

/** PATCH — 变更 Release 状态(如归档 ARCHIVED / 恢复 ACTIVE)。 */
export async function PATCH(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const status = (body as { status?: unknown } | null)?.status;
  if (typeof status !== 'string' || !(RELEASE_STATUS_VALUES as string[]).includes(status)) {
    return NextResponse.json(
      { error: 'validation_failed', message: 'status 不合法' },
      { status: 400 },
    );
  }

  const db = createDb(getPool());
  const existing = await db.select().from(releases).where(eq(releases.id, releaseId)).limit(1);
  const before = existing[0];
  if (!before) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const updated = await db
    .update(releases)
    .set({ status: status as typeof before.status, updated_at: new Date() })
    .where(eq(releases.id, releaseId))
    .returning();

  const after = updated[0];
  if (!after) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'release.update_status',
    entity_type: 'release',
    entity_id: releaseId,
    before: { status: before.status },
    after: { status: after.status },
    ip: clientIp(request),
  });

  return NextResponse.json(after);
}

/**
 * POST — 手动上传单个资产（raw 二进制流，非 multipart）。
 * 请求头：Content-Type 传真实类型；X-File-Name 传 URL 编码的原文件名。
 * 仅对 source=MANUAL 的 release 开放。
 */
export async function POST(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const rawName = request.headers.get('x-file-name');
  if (!rawName) {
    return NextResponse.json({ error: 'missing_file_name' }, { status: 400 });
  }
  let originalName: string;
  try {
    originalName = decodeURIComponent(rawName);
  } catch {
    return NextResponse.json({ error: 'invalid_file_name' }, { status: 400 });
  }
  originalName = path.basename(originalName.replace(/\\/g, '/'));
  if (!originalName) {
    return NextResponse.json({ error: 'invalid_file_name' }, { status: 400 });
  }

  const contentType = request.headers.get('content-type');
  if (!request.body) {
    return NextResponse.json({ error: 'empty_body' }, { status: 400 });
  }

  const db = createDb(getPool());
  const release = (await db.select().from(releases).where(eq(releases.id, releaseId)).limit(1))[0];
  if (!release) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (release.source !== ReleaseSource.MANUAL) {
    return NextResponse.json(
      { error: 'not_manual_release', message: '仅手动版本支持上传资产' },
      { status: 400 },
    );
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
  } catch (err) {
    if (err instanceof UploadTooLargeError) {
      return NextResponse.json(
        { error: 'too_large', message: `文件超过 ${err.maxBytes} 字节上限` },
        { status: 413 },
      );
    }
    throw err;
  }

  const assetRows = await db
    .insert(releaseAssets)
    .values({
      release_id: releaseId,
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
    return NextResponse.json({ error: 'create_asset_failed' }, { status: 500 });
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
    entity_id: releaseId,
    after: { asset_id: asset.id, name: asset.name, size: asset.size, digest: asset.digest },
    ip: clientIp(request),
  });

  return NextResponse.json(asset, { status: 201 });
}
