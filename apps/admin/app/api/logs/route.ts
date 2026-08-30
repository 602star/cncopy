import { NextResponse } from 'next/server';
import { createDb, listSystemLogs, pruneSystemLogs } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

const LEVELS = new Set(['debug', 'info', 'warn', 'error']);

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * GET /api/logs — 系统运行日志（G8）。
 * 参数：limit / before（游标）/ level / service / query。
 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const url = new URL(request.url);
  const level = url.searchParams.get('level') ?? undefined;
  const service = url.searchParams.get('service') ?? undefined;
  const query = url.searchParams.get('query') ?? undefined;
  const beforeRaw = url.searchParams.get('before');
  const limitRaw = url.searchParams.get('limit');

  const limit = limitRaw ? Math.min(500, Math.max(1, Number(limitRaw) || 200)) : 200;
  const before = beforeRaw ? Number(beforeRaw) : undefined;

  if (level && !LEVELS.has(level)) {
    return NextResponse.json({ error: 'validation_failed', message: 'level 取值不合法' }, { status: 400 });
  }

  const db = createDb(getPool());
  const rows = await listSystemLogs(db, {
    limit,
    before: before && Number.isInteger(before) && before > 0 ? before : undefined,
    level: level as 'debug' | 'info' | 'warn' | 'error' | undefined,
    service,
    query,
  });

  return NextResponse.json({ logs: rows, next_before: rows.length > 0 ? rows[rows.length - 1]!.id : null });
}

/**
 * DELETE /api/logs — 清理 N 天前的运行日志（默认 7 天）。
 * 复用 audit 留存语义：生产由 maintenance 自动轮转，此处提供手动入口。
 */
export async function DELETE(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const url = new URL(request.url);
  const daysRaw = Number(url.searchParams.get('days') || 7);
  const days = Number.isFinite(daysRaw) && daysRaw > 0 && daysRaw <= 365 ? daysRaw : 7;

  const db = createDb(getPool());
  const removed = await pruneSystemLogs(db, days);

  await writeAudit({
    action: 'logs.prune',
    entity_type: 'system',
    after: { retention_days: days, removed },
    ip: clientIp(request),
  });

  return NextResponse.json({ removed, retention_days: days });
}
