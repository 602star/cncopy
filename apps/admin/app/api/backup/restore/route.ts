import { NextResponse } from 'next/server';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveDbFile, snapshotDbTo } from '@cncopy/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * POST /api/backup/restore  body: { name }
 * 从快照恢复控制库。使用 SQLite 在线备份 API 将快照写回当前 DB 文件。
 * 注意:恢复期间应避免并发写操作;这是高危操作,需二次确认。
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== 'string' || !name.endsWith('.db')) {
    return NextResponse.json({ error: 'validation_failed', message: 'name 不合法' }, { status: 400 });
  }

  const dbFile = resolveDbFile();
  const src = path.join(path.dirname(dbFile), 'backups', path.basename(name));
  if (!existsSync(src)) {
    return NextResponse.json({ error: 'not_found', message: '快照不存在' }, { status: 404 });
  }

  try {
    // 以快照为源、当前 DB 文件为目标进行在线恢复。
    await snapshotDbTo(dbFile, src);
  } catch (err) {
    return NextResponse.json(
      { error: 'restore_failed', message: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }

  await writeAudit({
    action: 'backup.restore',
    entity_type: 'system',
    after: { name: path.basename(name) },
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}
