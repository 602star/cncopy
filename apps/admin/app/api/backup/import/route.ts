import { NextResponse } from 'next/server';
import { mkdirSync, statSync } from 'node:fs';
import { writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createDb, createPool, resolveDbFile, writeSystemLog } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * POST /api/backup/import — 上传一个快照 .db 文件并落为一条新快照。
 *
 * 只做「入库为快照」:不自动恢复,恢复仍走 /api/backup/restore 的二次确认流程,
 * 避免一次误上传直接覆盖线上数据。上传文件先做 SQLite 完整性校验。
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'validation_failed', message: '缺少上传文件' }, { status: 400 });
  }
  if (!file.name.toLowerCase().endsWith('.db')) {
    return NextResponse.json(
      { error: 'validation_failed', message: '仅支持 .db 快照文件' },
      { status: 400 },
    );
  }

  const dbFile = resolveDbFile();
  const dir = path.join(path.dirname(dbFile), 'backups');
  mkdirSync(dir, { recursive: true });

  // 文件名统一为 cncopy-import-<stamp>.db,避免覆盖已有快照,也避免用户文件名带路径/非法字符。
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `cncopy-import-${stamp}.db`);
  const buf = Buffer.from(await file.arrayBuffer());

  // 快速魔数校验:SQLite 文件头必须是 "SQLite format 3\0"。
  const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'ascii');
  if (buf.length < 100 || !buf.subarray(0, 16).equals(SQLITE_HEADER)) {
    return NextResponse.json(
      { error: 'validation_failed', message: '不是有效的 SQLite 数据库文件' },
      { status: 400 },
    );
  }

  // 落盘后用 better-sqlite3 打开做完整 integrity_check,坏文件直接拒绝并删除。
  await writeFile(target, buf);
  try {
    const probe = createPool(target);
    try {
      const ok = probe.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
      if (!ok || ok.integrity_check !== 'ok') {
        throw new Error('数据库完整性校验失败(integrity_check 未返回 ok)');
      }
    } finally {
      probe.close();
    }
  } catch (err) {
    await rm(target, { force: true }).catch(() => undefined);
    return NextResponse.json(
      { error: 'validation_failed', message: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }

  const st = statSync(target);
  const snapshot = { name: path.basename(target), size: st.size, created_at: st.mtime.toISOString() };

  await writeAudit({
    action: 'backup.import',
    entity_type: 'system',
    after: { name: snapshot.name, size: snapshot.size, original_name: file.name },
    ip: clientIp(request),
  });

  await writeSystemLog(createDb(getPool()), {
    service: 'admin',
    level: 'info',
    message: 'database snapshot imported',
    context: { name: snapshot.name, size: snapshot.size, original_name: file.name },
  });

  return NextResponse.json(snapshot, { status: 201 });
}
