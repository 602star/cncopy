import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveDbFile, snapshotDbTo } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * POST /api/backup/restore  body: { name }
 * 从快照恢复控制库。使用 SQLite 在线备份 API 将快照写回当前 DB 文件。
 * 注意:恢复期间应避免并发写操作;这是高危操作,需二次确认。
 */
export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const body = await request.json().catch(() => null);
    const name = (body as { name?: unknown } | null)?.name;
    if (typeof name !== 'string' || !name.endsWith('.db')) {
      return err('validation_failed', 400, { message: 'name 不合法' });
    }

    const dbFile = resolveDbFile();
    const src = path.join(path.dirname(dbFile), 'backups', path.basename(name));
    if (!existsSync(src)) {
      return err('not_found', 404, { message: '快照不存在' });
    }

    try {
      // 以快照为源、当前 DB 文件为目标进行在线恢复。
      await snapshotDbTo(dbFile, src);
    } catch (e) {
      return err('restore_failed', 500, { message: e instanceof Error ? e.message : String(e) });
    }

    await writeAudit({
      action: 'backup.restore',
      entity_type: 'system',
      after: { name: path.basename(name) },
      ip,
    });

    return ok({ ok: true });
  },
});
