import { NextResponse } from 'next/server';
import { auditLogs, createDb, desc, listLoginLogs, listSystemLogs } from '@cncopy/db';
import { clientIp, isAuthenticated } from '@/lib/auth';
import { getPool } from '@/lib/db';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

/**
 * 防 CSV 公式注入（OWASP）：以 = / + / - / @ / \t / \r 开头的单元格前置单引号。
 */
function csvCell(raw: unknown): string {
  const s = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/**
 * GET /api/logs/export?type=system|login|audit&limit=1000
 * 受管理员会话保护、上限 5000 条、防 CSV 公式注入，且强制写入导出审计日志。
 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const type = url.searchParams.get('type') ?? 'system';
  const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 1000) || 1000));

  if (type !== 'system' && type !== 'login' && type !== 'audit') {
    return NextResponse.json({ error: 'invalid_export_type' }, { status: 400 });
  }

  const db = createDb(getPool());
  let csv = '';
  let exportedCount = 0;

  if (type === 'system') {
    const rows = await listSystemLogs(db, {
      limit: Math.min(500, limit),
      level: (url.searchParams.get('level') || undefined) as 'debug' | 'info' | 'warn' | 'error' | undefined,
      service: url.searchParams.get('service') || undefined,
      query: url.searchParams.get('query') || undefined,
      requestId: url.searchParams.get('request_id') || undefined,
    });
    exportedCount = rows.length;
    csv = toCsv(
      ['id', 'created_at', 'level', 'service', 'request_id', 'message', 'context'],
      rows.map((r) => [
        r.id,
        r.created_at.toISOString(),
        r.level,
        r.service,
        (r.context as Record<string, unknown> | null)?.request_id ?? '',
        r.message,
        r.context ? JSON.stringify(r.context) : '',
      ]),
    );
  } else if (type === 'login') {
    const result = await listLoginLogs(db, {
      page: 1,
      pageSize: Math.min(200, limit),
      status: url.searchParams.get('status') || undefined,
      query: url.searchParams.get('query') || undefined,
    });
    exportedCount = result.logs.length;
    csv = toCsv(
      ['id', 'created_at', 'username', 'status', 'ip', 'address', 'method', 'message', 'user_agent'],
      result.logs.map((r) => [
        r.id,
        r.created_at.toISOString(),
        r.username,
        r.status,
        r.ip,
        r.address ?? '',
        r.method,
        r.message ?? '',
        r.user_agent ?? '',
      ]),
    );
  } else {
    const rows = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.id))
      .limit(Math.min(1000, limit));
    exportedCount = rows.length;
    csv = toCsv(
      ['id', 'created_at', 'actor', 'action', 'entity_type', 'entity_id', 'ip_hash'],
      rows.map((r) => [
        r.id,
        r.created_at.toISOString(),
        r.actor,
        r.action,
        r.entity_type,
        r.entity_id ?? '',
        r.ip_hash ?? '',
      ]),
    );
  }

  await writeAudit({
    action: 'logs.export',
    entity_type: 'system',
    after: { type, count: exportedCount },
    ip: clientIp(request),
  });

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="cncopy-${type}-logs-${stamp}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
