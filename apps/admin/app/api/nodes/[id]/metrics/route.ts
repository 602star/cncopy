import { NextResponse } from 'next/server';
import { createDb, desc, eq, gatewayMetrics, gatewayNodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** GET — 节点最近 N 条指标(默认 60)。 */
export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const nodePk = Number(id);
  if (!Number.isInteger(nodePk) || nodePk <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const url = new URL(request.url);
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 60));

  const db = createDb(getPool());
  const node = await db.select().from(gatewayNodes).where(eq(gatewayNodes.id, nodePk)).limit(1);
  if (!node[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const metrics = await db
    .select()
    .from(gatewayMetrics)
    .where(eq(gatewayMetrics.node_id, node[0].node_id))
    .orderBy(desc(gatewayMetrics.reported_at))
    .limit(limit);

  return NextResponse.json({ metrics: metrics.reverse() });
}
