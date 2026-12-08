import { NextResponse } from 'next/server';
import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import path from 'node:path';
import { createConnection, createDb, resolveDbFile, writeSystemLog } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

/** 默认允许导入的最大 SQLite 快照体积（512MB），可通过 BACKUP_IMPORT_MAX_BYTES 覆盖。 */
const DEFAULT_MAX_IMPORT_BYTES = 512 * 1024 * 1024;

function maxImportBytes(): number {
  const raw = Number(process.env.BACKUP_IMPORT_MAX_BYTES);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_IMPORT_BYTES;
}

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * POST /api/backup/import — 上传一个快照 .db 文件并落为一条新快照。
 *
 * 只做「入库为快照」:不自动恢复,恢复仍走 /api/backup/restore 的二次确认流程,
 * 避免一次误上传直接覆盖线上数据。流式落盘（避免整文件读入内存）并做大小上限与 SQLite 完整性校验。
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

  const limitBytes = maxImportBytes();
  if (file.size > limitBytes) {
    return NextResponse.json(
      {
        error: 'file_too_large',
        message: `快照文件超过大小上限（${Math.round(limitBytes / (1024 * 1024))} MB）`,
      },
      { status: 413 },
    );
  }
  if (file.size < 100) {
    return NextResponse.json(
      { error: 'validation_failed', message: '不是有效的 SQLite 数据库文件' },
      { status: 400 },
    );
  }

  const dbFile = resolveDbFile();
  const dir = path.join(path.dirname(dbFile), 'backups');
  mkdirSync(dir, { recursive: true });

  // 文件名统一为 cncopy-import-<stamp>.db,避免覆盖已有快照,也避免用户文件名带路径/非法字符。
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `cncopy-import-${stamp}.db`);

  // 流式写盘并实时计量，避免大快照占满 Node 堆内存
  try {
    let written = 0;
    const webStream = file.stream() as unknown as NodeWebReadableStream<Uint8Array>;
    const nodeStream = Readable.fromWeb(webStream);
    nodeStream.on('data', (chunk: Buffer) => {
      written += chunk.length;
      if (written > limitBytes) {
        nodeStream.destroy(new Error('FILE_TOO_LARGE'));
      }
    });
    await pipeline(nodeStream, createWriteStream(target, { flags: 'wx', mode: 0o600 }));
  } catch (err) {
    await rm(target, { force: true }).catch(() => undefined);
    if (err instanceof Error && err.message === 'FILE_TOO_LARGE') {
      return NextResponse.json(
        {
          error: 'file_too_large',
          message: `快照文件超过大小上限（${Math.round(limitBytes / (1024 * 1024))} MB）`,
        },
        { status: 413 },
      );
    }
    return NextResponse.json(
      { error: 'upload_failed', message: '快照写入失败' },
      { status: 500 },
    );
  }

  // 快速魔数校验:SQLite 文件头必须是 "SQLite format 3\0"。
  const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'ascii');
  try {
    const fh = await open(target, 'r');
    try {
      const header = Buffer.alloc(16);
      const { bytesRead } = await fh.read(header, 0, 16, 0);
      if (bytesRead < 16 || !header.equals(SQLITE_HEADER)) {
        await rm(target, { force: true }).catch(() => undefined);
        return NextResponse.json(
          { error: 'validation_failed', message: '不是有效的 SQLite 数据库文件' },
          { status: 400 },
        );
      }
    } finally {
      await fh.close();
    }
  } catch {
    await rm(target, { force: true }).catch(() => undefined);
    return NextResponse.json(
      { error: 'validation_failed', message: '无法读取上传文件' },
      { status: 400 },
    );
  }

  // 用 better-sqlite3 打开做完整 integrity_check,坏文件直接拒绝并删除。
  try {
    const probe = createConnection(target);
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
