/**
 * 进程内水位 / 业务队列观测。
 *
 * 这些指标由 web/admin 各自的装配点在运行时设值（限流 store 大小、站点缓存条目、
 * 事件缓冲深度、同步队列深度等），本模块只提供 gauge 注册与 set 助手。
 */
import { Gauge } from 'prom-client';
import { registerOrReuse } from './registry';

const rateLimitKeys = registerOrReuse<Gauge>(
  'cncopy_rate_limit_keys',
  () =>
    new Gauge({
      name: 'cncopy_rate_limit_keys',
      help: 'In-memory rate-limit store key count.',
      labelNames: ['service'] as const,
    }),
);

const siteCacheEntries = registerOrReuse<Gauge>(
  'cncopy_site_cache_entries',
  () =>
    new Gauge({
      name: 'cncopy_site_cache_entries',
      help: 'Site resolver cache entry count.',
      labelNames: ['service'] as const,
    }),
);

const eventBufferDepth = registerOrReuse<Gauge>(
  'cncopy_event_buffer_depth',
  () =>
    new Gauge({
      name: 'cncopy_event_buffer_depth',
      help: 'Pending event buffer depth before flush.',
      labelNames: ['service'] as const,
    }),
);

const syncJobsGauge = registerOrReuse<Gauge>(
  'cncopy_sync_jobs',
  () =>
    new Gauge({
      name: 'cncopy_sync_jobs',
      help: 'Sync job queue depth by status.',
      labelNames: ['service', 'status'] as const,
    }),
);

export function setRateLimitKeys(service: string, n: number): void {
  rateLimitKeys.set({ service }, n);
}

export function setSiteCacheEntries(service: string, n: number): void {
  siteCacheEntries.set({ service }, n);
}

export function setEventBufferDepth(service: string, n: number): void {
  eventBufferDepth.set({ service }, n);
}

export function setSyncJobs(service: string, status: string, n: number): void {
  syncJobsGauge.set({ service, status }, n);
}
