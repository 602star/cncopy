import crypto from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineApi, err, ok } from '@/lib/api';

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
export const POST = defineApi({
  handler: async ({ request }) => {
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) {
      return err('validation_failed', 400, { message: '缺少图片文件' });
    }

    const ext = MIME_TO_EXT[file.type];
    if (!ext) {
      return err('validation_failed', 400, { message: '仅支持 PNG / JPEG / WEBP / GIF 图片' });
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      return err('file_too_large', 413, { message: '图片大小需在 5 MB 以内' });
    }

    const dir = imageRoot();
    mkdirSync(dir, { recursive: true });
    const filename = `${crypto.randomUUID()}.${ext}`;
    const target = path.join(dir, filename);
    const buf = Buffer.from(await file.arrayBuffer());
    await writeFile(target, buf, { mode: 0o644 });

    return ok({
      ok: true,
      filename,
      url: `/api/content/images/${filename}`,
    });
  },
});
