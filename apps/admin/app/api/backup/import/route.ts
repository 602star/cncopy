import { createWriteStream, mkdirSync, statSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import path from 'node:path';
import { createConnection, resolveDbFile, SETTINGS_KEYS, writeSystemLog } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { created, defineApi, err } from '@/lib/api';
import { getIntSetting } from '@/lib/settings';

export const runtime = 'nodejs';

/** 默认允许导入的最大 SQLite 快照体积（512MB），优先读取设置（MB），其次 BACKUP_IMPORT_MAX_BYTES。 */
const DEFAULT_MAX_IMPORT_BYTES = 512 * 1024 * 1024;

async function maxImportBytes(): Promise<number> {
  const mb = await getIntSetting(SETTINGS_KEYS.BACKUP_IMPORT_MAX_MB);
  if (Number.isFinite(mb) && mb >= 1) return mb * 1024 * 1024;
  const raw = Number(process.env.BACKUP_IMPORT_MAX_BYTES);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MAX_IMPORT_BYTES;
}

/**
 * POST /api/backup/import — 上传一个快照 .db 文件并落为一条新快照。
 *
 * 只做「入库为快照」:不自动恢复,恢复仍走 /api/backup/restore 的二次确认流程,
 * 避免一次误上传直接覆盖线上数据。
 * 优先接收原始二进制流（application/octet-stream + x-filename），真正零缓冲直写磁盘，
 * 避免 request.formData() 把大快照整包吃进 Node 堆内存；同时兼容 multipart/form-data 旧客户端。
 */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const limitBytes = await maxImportBytes();
    const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
    const isMultipart = contentType.includes('multipart/form-data');

    let originalName = 'snapshot.db';
    let webStream: NodeWebReadableStream<Uint8Array> | null = null;

    if (isMultipart) {
      const contentLen = Number(request.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLen) && contentLen > limitBytes + 1024 * 1024) {
        return err('file_too_large', 413, {
          message: `快照文件超过大小上限（${Math.round(limitBytes / (1024 * 1024))} MB）`,
        });
      }
      const form = await request.formData().catch(() => null);
      const file = form?.get('file');
      if (!(file instanceof File)) {
        return err('validation_failed', 400, { message: '缺少上传文件' });
      }
      originalName = file.name;
      if (file.size > limitBytes) {
        return err('file_too_large', 413, {
          message: `快照文件超过大小上限（${Math.round(limitBytes / (1024 * 1024))} MB）`,
        });
      }
      if (file.size < 100) {
        return err('validation_failed', 400, { message: '不是有效的 SQLite 数据库文件' });
      }
      webStream = file.stream() as unknown as NodeWebReadableStream<Uint8Array>;
    } else {
      const rawName = request.headers.get('x-filename');
      if (rawName) {
        try {
          originalName = decodeURIComponent(rawName);
        } catch {
          originalName = rawName;
        }
      }
      const contentLen = Number(request.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLen) && contentLen > limitBytes) {
        return err('file_too_large', 413, {
          message: `快照文件超过大小上限（${Math.round(limitBytes / (1024 * 1024))} MB）`,
        });
      }
      if (!request.body) {
        return err('validation_failed', 400, { message: '缺少上传文件' });
      }
      webStream = request.body as unknown as NodeWebReadableStream<Uint8Array>;
    }

    if (!originalName.toLowerCase().endsWith('.db')) {
      return err('validation_failed', 400, { message: '仅支持 .db 快照文件' });
    }

    const dbFile = resolveDbFile();
    const dir = path.join(path.dirname(dbFile), 'backups');
    mkdirSync(dir, { recursive: true });

    // 文件名统一为 cncopy-import-<stamp>.db,避免覆盖已有快照,也避免用户文件名带路径/非法字符。
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(dir, `cncopy-import-${stamp}.db`);

    // 真正流式写盘并实时计量，内存占用恒定
    let written = 0;
    try {
      const nodeStream = Readable.fromWeb(webStream);
      nodeStream.on('data', (chunk: Buffer) => {
        written += chunk.length;
        if (written > limitBytes) {
          nodeStream.destroy(new Error('FILE_TOO_LARGE'));
        }
      });
      await pipeline(nodeStream, createWriteStream(target, { flags: 'wx', mode: 0o600 }));
    } catch (e) {
      await rm(target, { force: true }).catch(() => undefined);
      if (e instanceof Error && e.message === 'FILE_TOO_LARGE') {
        return err('file_too_large', 413, {
          message: `快照文件超过大小上限（${Math.round(limitBytes / (1024 * 1024))} MB）`,
        });
      }
      return err('upload_failed', 500, { message: '快照写入失败' });
    }

    if (written < 100) {
      await rm(target, { force: true }).catch(() => undefined);
      return err('validation_failed', 400, { message: '不是有效的 SQLite 数据库文件' });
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
          return err('validation_failed', 400, { message: '不是有效的 SQLite 数据库文件' });
        }
      } finally {
        await fh.close();
      }
    } catch {
      await rm(target, { force: true }).catch(() => undefined);
      return err('validation_failed', 400, { message: '无法读取上传文件' });
    }

    // 用 better-sqlite3 打开做完整 integrity_check,坏文件直接拒绝并删除。
    try {
      const probe = createConnection(target);
      try {
        if(probe.prepare("SELECT 1 FROM sqlite_master WHERE name='release_checks'").get()){
          probe.prepare("INSERT INTO releases_fts(releases_fts,rank) VALUES('integrity-check',1)").run();
        }
        const check = probe.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
        if (!check || check.integrity_check !== 'ok') {
          throw new Error('数据库完整性校验失败(integrity_check 未返回 ok)');
        }
      } finally {
        probe.close();
      }
    } catch (e) {
      await rm(target, { force: true }).catch(() => undefined);
      return err('validation_failed', 400, { message: e instanceof Error ? e.message : String(e) });
    }

    const st = statSync(target);
    const snapshot = { name: path.basename(target), size: st.size, created_at: st.mtime.toISOString() };

    await writeAudit({
      action: 'backup.import',
      entity_type: 'system',
      after: { name: snapshot.name, size: snapshot.size, original_name: originalName },
      ip,
    });

    await writeSystemLog(db, {
      service: 'admin',
      level: 'info',
      message: 'database snapshot imported',
      context: { name: snapshot.name, size: snapshot.size, original_name: originalName },
    });

    return created(snapshot);
  },
});
