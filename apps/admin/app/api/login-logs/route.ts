import { listLoginLogs, pruneLoginLogs } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const STATUSES = new Set(['success', 'fail', 'lockout']);

function parseDateParam(url: URL, key: string): Date | undefined {
  const raw = url.searchParams.get(key);
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/**
 * GET /api/login-logs?page=1&pageSize=20&status=&username=&query=&from=&to=
 * 只读登录日志（安全审计，含明文 IP + 来源地址 + 结果）。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
    const status = url.searchParams.get('status') ?? undefined;
    const username = (url.searchParams.get('username') ?? '').trim() || undefined;
    const query = (url.searchParams.get('query') ?? '').trim() || undefined;

    if (status && !STATUSES.has(status)) {
      return err('validation_failed', 400, { message: 'status 取值不合法' });
    }

    const from = parseDateParam(url, 'from');
    const to = parseDateParam(url, 'to');
    if (from && to && from.getTime() > to.getTime()) {
      return err('validation_failed', 400, { message: 'from 不能晚于 to' });
    }

    const result = await listLoginLogs(db, { page, pageSize, status, username, query, from, to });
    return ok(result);
  },
});

/**
 * DELETE /api/login-logs?days=30 — 清理 N 天前的登录日志（默认 30 天）。
 * 登录日志涉及安全审计证据，默认保留更短以兼顾隐私；生产可再由 maintenance 轮转。
 */
export const DELETE = defineApi({
  handler: async ({ db, request, ip }) => {
    const url = new URL(request.url);
    const daysRaw = Number(url.searchParams.get('days') || 30);
    const days = Number.isFinite(daysRaw) && daysRaw > 0 && daysRaw <= 3650 ? daysRaw : 30;

    const removed = await pruneLoginLogs(db, days);

    await writeAudit({
      action: 'logs.prune',
      entity_type: 'system',
      after: { target: 'login_logs', retention_days: days, removed },
      ip,
    });

    return ok({ removed, retention_days: days });
  },
});
