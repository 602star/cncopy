import { resolveUploadRoot } from '@/lib/blob-store';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

const SAFE_NAME_RE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ name: string }> },
): Promise<NextResponse> {
  const { name } = await context.params;
  const match = SAFE_NAME_RE.exec(name);
  if (!match) {
    return new NextResponse('not found', { status: 404 });
  }
  const root = resolveUploadRoot();
  // 旧版按 admin 进程的工作目录解析相对路径。
  const legacy = path.resolve(process.env.UPLOAD_ROOT?.trim() || './data/uploads');
  try {
    const data = await readFile(path.join(root, 'content-images', name)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT' || root === legacy) throw error;
        return readFile(path.join(legacy, 'content-images', name));
      },
    );
    return new NextResponse(data, {
      status: 200,
      headers: {
        'Content-Type': EXT_TO_MIME[match[1]!] ?? 'application/octet-stream',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new NextResponse('not found', { status: 404 });
  }
}
