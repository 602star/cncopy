/**
 * 进程内水位 / 业务队列观测。
 *
 * 这些指标由 web/admin 各自的装配点在运行时设值（限流 store 大小、站点缓存条目、
 * 事件缓冲深度、同步队列深度等），本模块只提供 gauge 注册与 set 助手。
 */
import { Gauge, Counter } from 'prom-client';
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

const eventFlushTotal = registerOrReuse<Counter>(
  'cncopy_event_flush_total',
  () =>
    new Counter({
      name: 'cncopy_event_flush_total',
      help: 'Download and ad event buffer flush attempts by outcome.',
      labelNames: ['service', 'outcome'] as const,
    }),
);

const eventFlushedCount = registerOrReuse<Counter>(
  'cncopy_event_flushed_total',
  () =>
    new Counter({
      name: 'cncopy_event_flushed_total',
      help: 'Download and ad events successfully persisted (flush 批量 INSERT 行数)。',
      labelNames: ['service'] as const,
    }),
);

const eventDroppedCount = registerOrReuse<Counter>(
  'cncopy_event_dropped_total',
  () =>
    new Counter({
      name: 'cncopy_event_dropped_total',
      help: 'Download and ad events lost due to queue overflow or enqueue failure.',
      labelNames: ['service'] as const,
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

/** 限流拒绝 counter（按用途：redeem/…）。 */
const rateLimitedTotal = registerOrReuse<Counter>(
  'cncopy_rate_limited_total',
  () =>
    new Counter({
      name: 'cncopy_rate_limited_total',
      help: 'Requests rejected by in-memory rate limiting.',
      labelNames: ['service', 'purpose'] as const,
    }),
);

/** 记录一次限流拒绝（滥用/攻击信号）。 */
export function recordRateLimited(service: string, purpose: string): void {
  rateLimitedTotal.inc({ service, purpose });
}

/** 记录一次事件 flush 尝试的结果（成功 / 失败）。 */
export function recordEventFlush(service: string, outcome: 'success' | 'failed'): void {
  eventFlushTotal.inc({ service, outcome });
}

/** 记录成功持久化的事件条数。 */
export function recordEventsFlushed(service: string, count: number): void {
  eventFlushedCount.inc({ service }, count);
}

/** 记录因 flush 失败而丢失的事件条数。 */
export function recordEventsDropped(service: string, count: number): void {
  eventDroppedCount.inc({ service }, count);
}
