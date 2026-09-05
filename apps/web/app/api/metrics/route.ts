import { metricsText } from '@cncopy/observability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/metrics — Prometheus 文本指标。
 *
 * 鉴权策略：纯网络隔离（compose 内网 + nginx 不对外暴露本路径）。
 * 生产由反向代理限制来源；本路由本身不返回敏感数据（仅聚合计数与水位）。
 */
export async function GET(): Promise<Response> {
  return new Response(await metricsText(), {
    headers: {
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
