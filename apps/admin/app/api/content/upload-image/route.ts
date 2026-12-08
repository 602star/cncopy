import crypto from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function imageRoot(): string {
  const uploadRoot = (process.env.UPLOAD_ROOT ?? './data/uploads').trim();
  return path.resolve(uploadRoot, 'content-images');
}

/**
 * POST /api/content/upload-image — 后台 Markdown 编辑器本地图片上传（PNG/JPEG/WEBP/GIF，最大 5MB）。
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'validation_failed', message: '缺少图片文件' }, { status: 400 });
  }

  const ext = MIME_TO_EXT[file.type];
  if (!ext) {
    return NextResponse.json(
      { error: 'validation_failed', message: '仅支持 PNG / JPEG / WEBP / GIF 图片' },
      { status: 400 },
    );
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: 'file_too_large', message: '图片大小需在 5 MB 以内' },
      { status: 413 },
    );
  }

  const dir = imageRoot();
  mkdirSync(dir, { recursive: true });
  const filename = `${crypto.randomUUID()}.${ext}`;
  const target = path.join(dir, filename);
  const buf = Buffer.from(await file.arrayBuffer());
  await writeFile(target, buf, { mode: 0o644 });

  return NextResponse.json({
    ok: true,
    filename,
    url: `/api/content/images/${filename}`,
  });
}
