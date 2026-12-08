/**
 * HTTP 请求量 / 延迟 / 并发观测。
 *
 * 暴露 `observeHttp` 供 web/admin 路由骨架（admin 的 defineApi、web 的关键路由包装）
 * 在请求完成时上报。服务标识（service）由装配时绑定。
 */
import { Counter, Histogram, Gauge } from 'prom-client';
import { registerOrReuse } from './registry';

const requestsTotal = registerOrReuse<Counter>(
  'cncopy_http_requests_total',
  () =>
    new Counter({
      name: 'cncopy_http_requests_total',
      help: 'Total HTTP requests handled by this service.',
      labelNames: ['service', 'method', 'route', 'status'] as const,
    }),
);

const durationSeconds = registerOrReuse<Histogram>(
  'cncopy_http_request_duration_seconds',
  () =>
    new Histogram({
      name: 'cncopy_http_request_duration_seconds',
      help: 'HTTP request duration in seconds.',
      labelNames: ['service', 'method', 'route'] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    }),
);

const inflight = registerOrReuse<Gauge>(
  'cncopy_http_inflight_requests',
  () =>
    new Gauge({
      name: 'cncopy_http_inflight_requests',
      help: 'Current in-flight HTTP requests.',
      labelNames: ['service'] as const,
    }),
);

const searchDuration = registerOrReuse<Histogram>(
  'cncopy_search_duration_seconds',
  () =>
    new Histogram({
      name: 'cncopy_search_duration_seconds',
      help: 'Search request duration in seconds, split by FTS5 vs LIKE fallback path.',
      labelNames: ['service', 'path'] as const,
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    }),
);

/** 观测一次搜索请求延迟，按检索路径分桶（FTS5 / LIKE 回退）。 */
export function observeSearchDuration(service: string, path: 'fts' | 'like', durationMs: number): void {
  searchDuration.observe({ service, path }, durationMs / 1000);
}

const searchCacheTotal = registerOrReuse<Counter>(
  'cncopy_search_cache_total',
  () =>
    new Counter({
      name: 'cncopy_search_cache_total',
      help: 'Search result cache lookups by outcome (hit / miss).',
      labelNames: ['service', 'outcome'] as const,
    }),
);

/** 记录一次站内搜索缓存命中/未命中，用于量化缓存收益。 */
export function observeSearchCache(service: string, outcome: 'hit' | 'miss'): void {
  searchCacheTotal.inc({ service, outcome });
}

/** 路由标签：把动态路径段（数字 ID / UUID / 令牌 / 版本号 / 文章 slug）归一化，防止扫描器或长尾路由导致 Prometheus 基数爆炸。 */
export function normalizeRoute(path: string): string {
  const clean = (path.split('?')[0] ?? path)
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:uuid')
    .replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, '/:hex')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/^(\/releases)\/[^/]+/, '$1/:tag')
    .replace(/^(\/guides)\/[^/]+/, '$1/:slug')
    .replace(/^(\/d)\/[^/]+/, '$1/:ticket');
  const parts = clean.split('/').filter(Boolean);
  if (parts.length > 4) {
    return `/${parts.slice(0, 4).join('/')}/...`;
  }
  return clean || '/';
}

/** 观测一次完成的请求。 */
export function observeHttp(
  service: string,
  method: string,
  route: string,
  status: number,
  durationMs: number,
): void {
  const label = normalizeRoute(route);
  requestsTotal.inc({ service, method, route: label, status: String(status) });
  durationSeconds.observe({ service, method, route: label }, durationMs / 1000);
}

/** 进入请求时自增并发（在 finally 里必须调用对应的 inflightDec）。 */
export function inflightInc(service: string): void {
  inflight.inc({ service });
}

/** 请求结束时自减并发。 */
export function inflightDec(service: string): void {
  inflight.dec({ service });
}
