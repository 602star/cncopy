import { NextResponse } from 'next/server';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { resolveDbFile } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineParamApi, err, rawResponse } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/backup/[name] — 下载指定快照文件(数据库快照的「导出」半边)。
 *
 * name 必须为 backups 目录下的 .db 文件名;path.basename 拒绝路径穿越。
 */
export const GET = defineParamApi<{ name: string }>({
  handler: async ({ ip }, { name }) => {
    const safeName = path.basename(decodeURIComponent(name));
    if (!safeName.endsWith('.db') || safeName === '.db') {
      return err('validation_failed', 400, { message: 'name 不合法' });
    }

    const dir = path.join(path.dirname(resolveDbFile()), 'backups');
    const file = path.join(dir, safeName);
    if (!existsSync(file)) {
      return err('not_found', 404, { message: '快照不存在' });
    }

    const st = statSync(file);
    await writeAudit({
      action: 'backup.download',
      entity_type: 'system',
      after: { name: safeName, size: st.size },
      ip,
    });

    const stream = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
    return rawResponse(
      new NextResponse(stream, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(st.size),
          'Content-Disposition': `attachment; filename="${safeName}"`,
        },
      }),
    );
  },
});
