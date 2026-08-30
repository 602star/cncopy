import { NextResponse } from 'next/server';
import { createDb, desc, eq, gatewayMetrics, gatewayNodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { nodeCreateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const list = await db.select().from(gatewayNodes).orderBy(gatewayNodes.id);

  // 附带每个节点最新一条指标(N+1,节点数很小)。
  const nodes = await Promise.all(
    list.map(async (n) => {
      const [latest] = await db
        .select()
        .from(gatewayMetrics)
        .where(eq(gatewayMetrics.node_id, n.node_id))
        .orderBy(desc(gatewayMetrics.reported_at))
        .limit(1);
      return { ...n, latest: latest ?? null };
    }),
  );

  return NextResponse.json({ nodes });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = nodeCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const inserted = await db
    .insert(gatewayNodes)
    .values({
      node_id: d.node_id,
      name: d.name,
      endpoint: d.endpoint,
      region: d.region,
      max_bandwidth_mbps: d.max_bandwidth_mbps,
      weight: d.weight,
      enabled: d.enabled,
    })
    .returning();

  const row = inserted[0];
  if (!row) return NextResponse.json({ error: 'insert_failed' }, { status: 500 });

  await writeAudit({
    action: 'gateway_node.create',
    entity_type: 'gateway_node',
    entity_id: row.id,
    after: { node_id: row.node_id, name: row.name, endpoint: row.endpoint },
    ip: clientIp(request),
  });

  return NextResponse.json(row, { status: 201 });
}
