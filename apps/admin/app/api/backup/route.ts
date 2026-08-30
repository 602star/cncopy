import { NextResponse } from 'next/server';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { createDb, resolveDbFile, snapshotDbTo, writeSystemLog } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

function backupsDir(): string {
  const dbFile = resolveDbFile();
  return path.join(path.dirname(dbFile), 'backups');
}

/** GET /api/backup — 列出已有快照。 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const dir = backupsDir();
  if (!existsSync(dir)) return NextResponse.json({ snapshots: [] });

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

  return NextResponse.json({ snapshots });
}

/** POST /api/backup — 生成在线快照。 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const dir = backupsDir();
  mkdirSync(dir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `cncopy-${stamp}.db`);

  try {
    await snapshotDbTo(target);
  } catch (err) {
    return NextResponse.json(
      { error: 'backup_failed', message: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }

  const st = statSync(target);
  const snapshot = { name: path.basename(target), size: st.size, created_at: st.mtime.toISOString() };

  await writeAudit({
    action: 'backup.create',
    entity_type: 'system',
    after: { name: snapshot.name, size: snapshot.size },
    ip: clientIp(request),
  });

  await writeSystemLog(createDb(getPool()), {
    service: 'admin',
    level: 'info',
    message: 'database snapshot created',
    context: { name: snapshot.name, size: snapshot.size },
  });

  return NextResponse.json(snapshot, { status: 201 });
}
