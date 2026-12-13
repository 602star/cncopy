import { desc, eq, gatewayMetrics, gatewayNodes } from '@cncopy/db';
import { defineIdApi, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** GET — 节点最近 N 条指标(默认 60)。 */
export const GET = defineIdApi({
  positive: true,
  handler: async ({ db, request }, nodePk) => {
    const url = new URL(request.url);
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 60));

    const node = await db.select().from(gatewayNodes).where(eq(gatewayNodes.id, nodePk)).limit(1);
    if (!node[0]) return notFound();

    const metrics = await db
      .select()
      .from(gatewayMetrics)
      .where(eq(gatewayMetrics.node_id, node[0].node_id))
      .orderBy(desc(gatewayMetrics.reported_at))
      .limit(limit);

    return ok({ metrics: metrics.reverse() });
  },
});
