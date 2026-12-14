import { alias, eq, gatewayMetrics, gatewayNodes, sql, type Db } from '@cncopy/db';

type Metric = typeof gatewayMetrics.$inferSelect;
export const priorMetric = alias(gatewayMetrics, 'prior_metric');

// 按节点和时间索引找上一秒或更早的最后一条，跳过同秒重复上报。
export const priorMetricJoin = eq(
  priorMetric.id,
  sql<number>`(
  SELECT prev.id FROM gateway_metrics prev
  WHERE prev.node_id = ${gatewayMetrics.node_id} AND prev.reported_at < ${gatewayMetrics.reported_at}
  ORDER BY prev.reported_at DESC, prev.id DESC LIMIT 1
)`,
);

export function measuredMetric(current: Metric, previous: Metric | null, maxMbps: number): Metric {
  const usage = current.bandwidth_usage;
  if (usage != null && usage >= 0 && usage <= 1) return current;
  let ratio = null;
  if (previous && maxMbps > 0 && previous.bytes_sent >= 0) {
    const seconds = (current.reported_at.getTime() - previous.reported_at.getTime()) / 1000;
    const bytes = current.bytes_sent - previous.bytes_sent;
    if (seconds > 0 && seconds <= 90 && bytes >= 0) {
      ratio = Math.min(1, (bytes * 8) / (seconds * maxMbps * 1_000_000));
    }
  }
  return { ...current, bandwidth_usage: ratio };
}

// 分档减少小幅流量波动引起的 Nginx reload，始终保留健康节点作为后备。
function routingWeight(weight: number, usage: number | null) {
  const scale =
    usage == null ? 0.5 : usage >= 0.95 ? 0.1 : usage >= 0.8 ? 0.5 : usage >= 0.6 ? 0.75 : 1;
  return Math.max(1, Math.round(weight * scale));
}

// 心跳与指标分别写入。二者都必须新鲜，最新一条异常不能被较早的成功记录覆盖。
export function gatewaySnapshot(db: Db, now = new Date()) {
  const cutoff = now.getTime() - 60_000;
  return db
    .select({ node: gatewayNodes, latest: gatewayMetrics, previous: priorMetric })
    .from(gatewayNodes)
    .leftJoin(
      gatewayMetrics,
      eq(
        gatewayMetrics.id,
        sql<number>`(
      SELECT gm.id FROM gateway_metrics gm WHERE gm.node_id = ${gatewayNodes.node_id}
      ORDER BY gm.reported_at DESC, gm.id DESC LIMIT 1
    )`,
      ),
    )
    .leftJoin(priorMetric, priorMetricJoin)
    .orderBy(gatewayNodes.id)
    .all()
    .map(({ node, latest, previous }) => {
      const health = !node.enabled
        ? 'disabled'
        : !node.last_heartbeat_at || node.last_heartbeat_at.getTime() < cutoff
          ? 'offline'
          : !latest || latest.reported_at.getTime() < cutoff
            ? 'stale'
            : !latest.healthy
              ? 'unhealthy'
              : 'ready';
      return {
        ...node,
        latest: latest && measuredMetric(latest, previous, node.max_bandwidth_mbps),
        health,
        routable: health === 'ready' && !!gatewayAddress(node.endpoint),
      } as const;
    });
}

// 控制面同时兼容 host:port 和 HTTP(S) 根地址。不得将路径、凭据或占位符交给代理。
export function gatewayAddress(endpoint: string) {
  if (!/^(?:https?:\/\/)?(?:[a-z0-9._-]+|\[[0-9a-f:]+\])(?::[0-9]+)?\/?$/i.test(endpoint))
    return null;
  try {
    const url = new URL(endpoint.includes('://') ? endpoint : 'http://' + endpoint);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.pathname !== '/' ||
      url.port === '0' ||
      url.hostname === 'auto-registered' ||
      !/^(?:[a-z0-9._-]+|\[[0-9a-f:]+\])$/i.test(url.hostname)
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

export function routeGateways(db: Db, now = new Date()) {
  const nodes = gatewaySnapshot(db, now)
    .filter((n) => n.routable)
    .map((n) => ({
      node_id: n.node_id,
      name: n.name,
      endpoint: n.endpoint,
      region: n.region,
      weight: n.weight,
      effective_weight: routingWeight(n.weight, n.latest!.bandwidth_usage),
      bandwidth_usage: n.latest!.bandwidth_usage,
      cache_hit_ratio: n.latest!.cache_hit_ratio,
      active_connections: n.latest!.active_connections,
    }))
    .sort(
      (a, b) =>
        (a.bandwidth_usage ?? 0.8) - (b.bandwidth_usage ?? 0.8) ||
        b.cache_hit_ratio - a.cache_hit_ratio ||
        b.weight - a.weight ||
        a.active_connections - b.active_connections ||
        a.node_id.localeCompare(b.node_id),
    );
  return nodes;
}
