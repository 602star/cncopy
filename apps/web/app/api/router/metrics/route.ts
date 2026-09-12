import { NextResponse } from 'next/server';
import { createDb, gatewayMetrics, gatewayNodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { withHttpObserve } from '@/lib/observe';

export const dynamic = 'force-dynamic';

/** Gateway 带宽指标上报 + 节点自动注册/心跳 */
export async function POST(request: Request) {
  return withHttpObserve('/api/router/metrics', 'POST', async () => {
    try {
      const body = await request.json();
      const {
        node_id,
        bytes_sent,
        bytes_origin,
        active_connections,
        cache_hit_ratio,
        bandwidth_usage,
        disk_usage,
        cpu_percent,
        memory_bytes,
        name: payloadName,
        endpoint: payloadEndpoint,
      } = body;

      if (!node_id) {
        return NextResponse.json({ error: 'node_id required' }, { status: 400 });
      }

      const db = createDb(getPool());
      const now = new Date();

      // 自动注册/更新节点心跳
      const nodeName = (payloadName as string) || node_id;
      const nodeEndpoint = (payloadEndpoint as string) || 'auto-registered';

      await db
        .insert(gatewayNodes)
        .values({
          node_id,
          name: nodeName,
          endpoint: nodeEndpoint,
          last_heartbeat_at: now,
          updated_at: now,
        })
        .onConflictDoUpdate({
          target: gatewayNodes.node_id,
          set: {
            last_heartbeat_at: now,
            updated_at: now,
            // 如果 payload 提供了 name/endpoint 则更新
            ...(payloadName ? { name: nodeName } : {}),
            ...(payloadEndpoint ? { endpoint: nodeEndpoint } : {}),
          },
        });

      // 写入指标
      await db.insert(gatewayMetrics).values({
        node_id,
        bytes_sent: bytes_sent ?? 0,
        bytes_origin: bytes_origin ?? 0,
        active_connections: active_connections ?? 0,
        cache_hit_ratio: cache_hit_ratio ?? 0,
        bandwidth_usage: bandwidth_usage ?? null,
        disk_usage: disk_usage ?? null,
        // 网关侧不可用时上报 -1（与 bandwidth_usage 同约定）：写 NULL，
        // 避免把「采样未完成 / 平台不支持」当成「占用为 0」。
        cpu_percent: typeof cpu_percent === 'number' && cpu_percent >= 0 ? cpu_percent : null,
        memory_bytes: typeof memory_bytes === 'number' && memory_bytes >= 0 ? memory_bytes : null,
        healthy: true,
      });

      return NextResponse.json({ ok: true, node_registered: true });
    } catch {
      return NextResponse.json({ error: 'internal_error' }, { status: 500 });
    }
  });
}