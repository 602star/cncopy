import { NextResponse } from 'next/server';
import { createDb, eq, gatewayNodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { nodeUpdateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function PATCH(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const nodePk = Number(id);
  if (!Number.isInteger(nodePk) || nodePk <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = nodeUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const updated = await db
    .update(gatewayNodes)
    .set({
      ...(d.node_id !== undefined ? { node_id: d.node_id } : {}),
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.endpoint !== undefined ? { endpoint: d.endpoint } : {}),
      ...(d.region !== undefined ? { region: d.region } : {}),
      ...(d.max_bandwidth_mbps !== undefined ? { max_bandwidth_mbps: d.max_bandwidth_mbps } : {}),
      ...(d.weight !== undefined ? { weight: d.weight } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
      updated_at: new Date(),
    })
    .where(eq(gatewayNodes.id, nodePk))
    .returning();

  const row = updated[0];
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'gateway_node.update',
    entity_type: 'gateway_node',
    entity_id: row.id,
    after: { node_id: row.node_id, name: row.name, enabled: row.enabled },
    ip: clientIp(request),
  });

  return NextResponse.json(row);
}

export async function DELETE(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const nodePk = Number(id);
  if (!Number.isInteger(nodePk) || nodePk <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());
  const existing = await db.select().from(gatewayNodes).where(eq(gatewayNodes.id, nodePk)).limit(1);
  if (!existing[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await db.delete(gatewayNodes).where(eq(gatewayNodes.id, nodePk));

  await writeAudit({
    action: 'gateway_node.delete',
    entity_type: 'gateway_node',
    entity_id: nodePk,
    before: { node_id: existing[0].node_id, name: existing[0].name },
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}
