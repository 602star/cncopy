import { NextResponse } from 'next/server';
import { createDb, gatewayNodes, gatewayMetrics, desc, eq } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { withHttpObserve } from '@/lib/observe';

export const dynamic = 'force-dynamic';

/**
 * Router 决策 API。
 * 读取控制库中的网关节点指标，返回最优节点。
 *
 * 调度策略:
 * 1. 过滤: 只考虑 enabled + healthy + 最近 60s 有心跳的节点
 * 2. 排序: 优先 bandwidth_usage 低 + cache_hit_ratio 高 + weight 大
 * 3. 返回: 最优节点 endpoint
 */
export async function GET() {
  return withHttpObserve('/api/router', 'GET', async () => {
    const db = createDb(getPool());
    const thresholdSec = Math.floor(Date.now() / 1000) - 60;

    const rows = await db
      .select({
        node_id: gatewayNodes.node_id,
        name: gatewayNodes.name,
        endpoint: gatewayNodes.endpoint,
        region: gatewayNodes.region,
        weight: gatewayNodes.weight,
        max_bandwidth_mbps: gatewayNodes.max_bandwidth_mbps,
        bandwidth_usage: gatewayMetrics.bandwidth_usage,
        cache_hit_ratio: gatewayMetrics.cache_hit_ratio,
        active_connections: gatewayMetrics.active_connections,
        healthy: gatewayMetrics.healthy,
        last_heartbeat_at: gatewayNodes.last_heartbeat_at,
      })
      .from(gatewayNodes)
      .leftJoin(gatewayMetrics, eq(gatewayNodes.node_id, gatewayMetrics.node_id))
      .where(eq(gatewayNodes.enabled, true))
      .orderBy(desc(gatewayNodes.weight));

    // 过滤: 健康 + 最近 60s 有心跳
    const healthy = rows.filter((r) => {
      if (r.healthy === false) return false;
      if (!r.last_heartbeat_at) return false;
      const heartbeatSec = Math.floor(r.last_heartbeat_at.getTime() / 1000);
      return heartbeatSec >= thresholdSec;
    });

    if (healthy.length === 0) {
      return NextResponse.json(
        { error: 'no_healthy_nodes', nodes: [] },
        { status: 503 },
      );
    }

    // 按 (bandwidth_usage 低 → cache_hit_ratio 高 → weight 高) 排序
    healthy.sort((a, b) => {
      const aBw = a.bandwidth_usage ?? 0;
      const bBw = b.bandwidth_usage ?? 0;
      if (aBw !== bBw) return aBw - bBw;
      const aHit = a.cache_hit_ratio ?? 0;
      const bHit = b.cache_hit_ratio ?? 0;
      if (aHit !== bHit) return bHit - aHit;
      return (b.weight ?? 5) - (a.weight ?? 5);
    });

    const best = healthy[0]!;

    return NextResponse.json({
      recommended: {
        node_id: best.node_id,
        name: best.name,
        endpoint: best.endpoint,
        region: best.region,
      },
      nodes: healthy.map((n) => ({
        node_id: n.node_id,
        name: n.name,
        endpoint: n.endpoint,
        region: n.region,
        bandwidth_usage: n.bandwidth_usage ?? 0,
        cache_hit_ratio: n.cache_hit_ratio ?? 0,
        active_connections: n.active_connections ?? 0,
      })),
    });
  });
}