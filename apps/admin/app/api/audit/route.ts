import { and, count, desc, eq, gte, like, lte, or, sql, auditLogs } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** 解析 ISO 时间参数；非法/缺失返回 undefined。 */
function parseDateParam(url: URL, key: string): Date | undefined {
  const raw = url.searchParams.get(key);
  if (!raw) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/**
 * GET /api/audit?page=1&pageSize=20&action=&entity_type=&actor=&from=&to=
 * 只读审计日志(服务端分页,audit 表会持续增长)。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
    const action = (url.searchParams.get('action') ?? '').trim();
    const entityType = (url.searchParams.get('entity_type') ?? '').trim();
    const actor = (url.searchParams.get('actor') ?? '').trim();
    const danger = url.searchParams.get('danger') === '1';

    const from = parseDateParam(url, 'from');
    const to = parseDateParam(url, 'to');
    if (from && to && from.getTime() > to.getTime()) {
      return err('validation_failed', 400, { message: 'from 不能晚于 to' });
    }

    const conditions = [];
    if (action) conditions.push(like(auditLogs.action, `%${action}%`));
    if (entityType) conditions.push(eq(auditLogs.entity_type, entityType));
    if (actor) conditions.push(eq(auditLogs.actor, actor));
    if (from) conditions.push(gte(auditLogs.created_at, from));
    if (to) conditions.push(lte(auditLogs.created_at, to));
    if (danger) {
      // 危险操作：删除 / 撤销 / 锁定 / 失败 / 恢复 / 清理 类。
      const suffixes = ['delete', 'remove', 'revoke', 'revoke_all', 'lockout', 'fail', 'restore', 'prune'];
      conditions.push(or(...suffixes.map((s) => like(auditLogs.action, `%.${s}`))));
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalRow] = await db.select({ total: count() }).from(auditLogs).where(where);
    const total = totalRow?.total ?? 0;

    const logs = await db
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.created_at), desc(auditLogs.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    return ok({ logs, total, page, pageSize });
  },
});

/**
 * DELETE /api/audit?days=90 — 清理 N 天前的操作审计日志（默认 90 天）。
 * 与 maintenance 的「归档后删除」不同，这里是简单删除的手动入口，
 * 供日志审计页快速清理（生产仍以 maintenance 的 archive+delete 为准）。
 */
export const DELETE = defineApi({
  handler: async ({ db, request, ip }) => {
    const url = new URL(request.url);
    const daysRaw = Number(url.searchParams.get('days') || 90);
    const days = Number.isFinite(daysRaw) && daysRaw > 0 && daysRaw <= 3650 ? daysRaw : 90;

    // created_at 为 integer(mode: 'timestamp')，存 Unix 秒；绑定 Date 会被拒绝，转秒比较。
    const cutoff = Math.floor((Date.now() - days * 86400_000) / 1000);
    const result = await db.delete(auditLogs).where(sql`${auditLogs.created_at} < ${cutoff}`);
    const removed = result.changes ?? 0;

    await writeAudit({
      action: 'logs.prune',
      entity_type: 'system',
      after: { target: 'audit_logs', retention_days: days, removed },
      ip,
    });

    return ok({ removed, retention_days: days });
  },
});
