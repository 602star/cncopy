import { gatewayAddress } from '@cncopy/services';
import { eq, gatewayNodes } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { nodeUpdateSchema } from '@/lib/validation';
import { defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const PATCH = defineIdApi({
  positive: true,
  body: nodeUpdateSchema,
  handler: async ({ db, ip }, id, d) => {
    if (d.endpoint !== undefined && !gatewayAddress(d.endpoint))
      return { kind: 'error', error: 'invalid_endpoint', status: 400 };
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
      .where(eq(gatewayNodes.id, id))
      .returning();

    const row = updated[0];
    if (!row) return notFound();

    await writeAudit({
      action: 'gateway_node.update',
      entity_type: 'gateway_node',
      entity_id: row.id,
      after: { node_id: row.node_id, name: row.name, enabled: row.enabled },
      ip,
    });

    return ok(row);
  },
});

export const DELETE = defineIdApi({
  positive: true,
  handler: async ({ db, ip }, id) => {
    const existing = await db.select().from(gatewayNodes).where(eq(gatewayNodes.id, id)).limit(1);
    const row = existing[0];
    if (!row) return notFound();

    await db.delete(gatewayNodes).where(eq(gatewayNodes.id, id));

    await writeAudit({
      action: 'gateway_node.delete',
      entity_type: 'gateway_node',
      entity_id: id,
      before: { node_id: row.node_id, name: row.name },
      ip,
    });

    return ok({ ok: true });
  },
});
