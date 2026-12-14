import { gatewayAddress } from '@cncopy/services';
import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createDb, gatewayMetrics, gatewayNodes } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { withHttpObserve } from '@/lib/observe';

export const dynamic = 'force-dynamic';

const NODE_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function finiteNonNegative(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function nullableMetric(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

/** Gateway 带宽指标上报 + 节点自动注册/心跳（需携带 GATEWAY_INTERNAL_TOKEN） */
export async function POST(request: Request) {
  return withHttpObserve('/api/router/metrics', 'POST', async () => {
    const expectedToken = (
      process.env.GATEWAY_INTERNAL_TOKEN ||
      process.env.INTERNAL_TOKEN ||
      ''
    ).trim();

    if (!expectedToken) {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'metrics_auth_not_configured' }, { status: 503 });
      }
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }

    const auth = request.headers.get('authorization') ?? '';
    if (!safeEqual(auth, `Bearer ${expectedToken}`)) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }

    try {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
      }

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

      if (typeof node_id !== 'string' || !NODE_ID_RE.test(node_id)) {
        return NextResponse.json({ error: 'invalid_node_id' }, { status: 400 });
      }

      if (body.healthy !== undefined && typeof body.healthy !== 'boolean') {
        return NextResponse.json({ error: 'invalid_health' }, { status: 400 });
      }
      const cleanName =
        typeof payloadName === 'string' && payloadName.trim().length > 0
          ? payloadName.trim().slice(0, 128)
          : undefined;

      let cleanEndpoint: string | undefined;
      if (payloadEndpoint !== undefined && payloadEndpoint !== null && payloadEndpoint !== '') {
        if (
          typeof payloadEndpoint !== 'string' ||
          payloadEndpoint.trim().length > 256 ||
          !gatewayAddress(payloadEndpoint.trim())
        ) {
          return NextResponse.json({ error: 'invalid_endpoint' }, { status: 400 });
        }
        cleanEndpoint = payloadEndpoint.trim().slice(0, 256);
      }

      const db = createDb(getPool());
      const now = new Date();

      // 自动注册/更新节点心跳
      const nodeName = cleanName || node_id;
      const nodeEndpoint = cleanEndpoint || 'auto-registered';

      db.transaction((tx) => {
        tx.insert(gatewayNodes)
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
              // 如果 payload 提供了合法 name/endpoint 则更新
              ...(cleanName ? { name: cleanName } : {}),
              ...(cleanEndpoint ? { endpoint: cleanEndpoint } : {}),
            },
          })
          .run();

        // 写入指标
        tx.insert(gatewayMetrics)
          .values({
            node_id,
            bytes_sent: finiteNonNegative(bytes_sent, -1),
            bytes_origin: finiteNonNegative(bytes_origin, 0),
            active_connections: finiteNonNegative(active_connections, 0),
            cache_hit_ratio: finiteNonNegative(cache_hit_ratio, 0),
            bandwidth_usage: nullableMetric(bandwidth_usage),
            disk_usage: nullableMetric(disk_usage),
            // 网关侧不可用时上报 -1（与 bandwidth_usage 同约定）：写 NULL，
            // 避免把「采样未完成 / 平台不支持」当成「占用为 0」。
            cpu_percent: nullableMetric(cpu_percent),
            memory_bytes: nullableMetric(memory_bytes),
            healthy: body.healthy !== false,
            reported_at: now,
          })
          .run();
      });

      return NextResponse.json({ ok: true, node_registered: true });
    } catch {
      return NextResponse.json({ error: 'internal_error' }, { status: 500 });
    }
  });
}
