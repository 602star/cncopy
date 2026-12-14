import { fullBackupSettings, verifiedBackups } from '@cncopy/maintenance';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveDbFile, snapshotDbTo, writeSystemLog } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { created, defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

function backupsDir(): string {
  const dbFile = resolveDbFile();
  return path.join(path.dirname(dbFile), 'backups');
}

/** GET /api/backup — 列出已有快照。 */
export const GET = defineApi({
  handler: ({ db }) => {
    const dir = backupsDir();
    const config = fullBackupSettings(db);
    let full;
    try {
      full = { ...config, latest: verifiedBackups()[0] ?? null, unreadable: false };
    } catch {
      full = { ...config, latest: null, unreadable: true };
    }
    if (!existsSync(dir)) return ok({ snapshots: [], full });

    const snapshots = readdirSync(dir)
      .filter((f) => f.endsWith('.db'))
      .map((f) => {
        const p = path.join(dir, f);
        const st = statSync(p);
        return {
          name: f,
          size: st.size,
          created_at: st.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return ok({ snapshots, full });
  },
});

/** POST /api/backup — 生成在线快照。 */
export const POST = defineApi({
  handler: async ({ db, ip }) => {
    const dir = backupsDir();
    mkdirSync(dir, { recursive: true });

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(dir, `cncopy-${stamp}.db`);

    try {
      await snapshotDbTo(target);
    } catch (e) {
      return err('backup_failed', 500, { message: e instanceof Error ? e.message : String(e) });
    }

    const st = statSync(target);
    const snapshot = { name: path.basename(target), size: st.size, created_at: st.mtime.toISOString() };

    await writeAudit({
      action: 'backup.create',
      entity_type: 'system',
      after: { name: snapshot.name, size: snapshot.size },
      ip,
    });

    await writeSystemLog(db, {
      service: 'admin',
      level: 'info',
      message: 'database snapshot created',
      context: { name: snapshot.name, size: snapshot.size },
    });

    return created(snapshot);
  },
});
