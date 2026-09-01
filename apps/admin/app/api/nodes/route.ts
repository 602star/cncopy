import { desc, eq, gatewayMetrics, gatewayNodes } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { nodeCreateSchema } from '@/lib/validation';
import { created, defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) => {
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

    return ok({ nodes });
  },
});

export const POST = defineApi({
  body: nodeCreateSchema,
  handler: async ({ db, ip }, d) => {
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
    if (!row) return { kind: 'error', error: 'insert_failed', status: 500 };

    await writeAudit({
      action: 'gateway_node.create',
      entity_type: 'gateway_node',
      entity_id: row.id,
      after: { node_id: row.node_id, name: row.name, endpoint: row.endpoint },
      ip,
    });

    return created(row);
  },
});
