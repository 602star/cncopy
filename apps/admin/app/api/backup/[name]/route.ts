import { NextResponse } from 'next/server';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { resolveDbFile } from '@cncopy/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

type Params = { params: Promise<{ name: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * GET /api/backup/[name] — 下载指定快照文件(数据库快照的「导出」半边)。
 *
 * name 必须为 backups 目录下的 .db 文件名;path.basename 拒绝路径穿越。
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { name } = await params;
  const safeName = path.basename(decodeURIComponent(name));
  if (!safeName.endsWith('.db') || safeName === '.db') {
    return NextResponse.json({ error: 'validation_failed', message: 'name 不合法' }, { status: 400 });
  }

  const dir = path.join(path.dirname(resolveDbFile()), 'backups');
  const file = path.join(dir, safeName);
  if (!existsSync(file)) {
    return NextResponse.json({ error: 'not_found', message: '快照不存在' }, { status: 404 });
  }

  const st = statSync(file);
  await writeAudit({
    action: 'backup.download',
    entity_type: 'system',
    after: { name: safeName, size: st.size },
    ip: clientIp(request),
  });

  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(st.size),
      'Content-Disposition': `attachment; filename="${safeName}"`,
    },
  });
}
