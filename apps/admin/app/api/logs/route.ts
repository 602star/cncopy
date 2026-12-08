import { listSystemLogs, pruneSystemLogs } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const LEVELS = new Set(['debug', 'info', 'warn', 'error']);

function parseDateParam(url: URL, key: string): Date | undefined {
  const raw = url.searchParams.get(key);
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/**
 * GET /api/logs — 系统运行日志（G8）。
 * 参数：limit / before（游标）/ level / service / query / from / to。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const level = url.searchParams.get('level') ?? undefined;
    const service = url.searchParams.get('service') ?? undefined;
    const query = url.searchParams.get('query') ?? undefined;
    const requestId = url.searchParams.get('request_id') ?? undefined;
    const beforeRaw = url.searchParams.get('before');
    const limitRaw = url.searchParams.get('limit');

    const limit = limitRaw ? Math.min(500, Math.max(1, Number(limitRaw) || 200)) : 200;
    const before = beforeRaw ? Number(beforeRaw) : undefined;

    if (level && !LEVELS.has(level)) {
      return err('validation_failed', 400, { message: 'level 取值不合法' });
    }

    const from = parseDateParam(url, 'from');
    const to = parseDateParam(url, 'to');
    if (from && to && from.getTime() > to.getTime()) {
      return err('validation_failed', 400, { message: 'from 不能晚于 to' });
    }

    const rows = await listSystemLogs(db, {
      limit,
      before: before && Number.isInteger(before) && before > 0 ? before : undefined,
      level: level as 'debug' | 'info' | 'warn' | 'error' | undefined,
      service,
      query,
      requestId,
      from,
      to,
    });

    return ok({ logs: rows, next_before: rows.length > 0 ? rows[rows.length - 1]!.id : null });
  },
});

/**
 * DELETE /api/logs — 清理 N 天前的运行日志（默认 7 天）。
 * 复用 audit 留存语义：生产由 maintenance 自动轮转，此处提供手动入口。
 */
export const DELETE = defineApi({
  handler: async ({ db, request, ip }) => {
    const url = new URL(request.url);
    const daysRaw = Number(url.searchParams.get('days') || 7);
    const days = Number.isFinite(daysRaw) && daysRaw > 0 && daysRaw <= 365 ? daysRaw : 7;

    const removed = await pruneSystemLogs(db, days);

    await writeAudit({
      action: 'logs.prune',
      entity_type: 'system',
      after: { retention_days: days, removed },
      ip,
    });

    return ok({ removed, retention_days: days });
  },
});
