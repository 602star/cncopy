import { NextResponse } from 'next/server';
import { and, count, createDb, desc, eq, like, auditLogs } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * GET /api/audit?page=1&pageSize=20&action=&entity_type=
 * 只读审计日志(服务端分页,audit 表会持续增长)。
 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(url.searchParams.get('pageSize')) || 20));
  const action = (url.searchParams.get('action') ?? '').trim();
  const entityType = (url.searchParams.get('entity_type') ?? '').trim();

  const db = createDb(getPool());
  const conditions = [];
  if (action) conditions.push(like(auditLogs.action, `%${action}%`));
  if (entityType) conditions.push(eq(auditLogs.entity_type, entityType));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRow] = await db
    .select({ total: count() })
    .from(auditLogs)
    .where(where);
  const total = totalRow?.total ?? 0;

  const logs = await db
    .select()
    .from(auditLogs)
    .where(where)
    .orderBy(desc(auditLogs.created_at), desc(auditLogs.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return NextResponse.json({ logs, total, page, pageSize });
}
