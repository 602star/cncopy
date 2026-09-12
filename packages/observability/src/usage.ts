/**
 * 服务进程占用（service_metrics）读写。
 *
 * web 与 admin 是各自独立的 Node 进程，prom-client registry 天生隔离：
 * admin 页面**读不到** web 进程的 CPU / 内存。因此这里照搬网关节点的
 * 「同机直写」思路 —— 每个服务把自己最近一次进程占用写进控制库，
 * admin 页面统一读取，无论该服务是否与本进程同源。
 *
 * 读写都是 best-effort：观测失败绝不能影响业务主路径。
 */
import type Database from 'better-sqlite3';
import { createLogger } from '@cncopy/shared';
import { rawPrepare } from './sqlite';
import type { ProcessStats } from './process';

const logger = createLogger('observability');

/** 控制库中的服务占用表（与 packages/db 的 drizzle schema 对齐）。 */
export const SERVICE_METRICS_TABLE = 'service_metrics';

/** 一行服务占用记录（已换算为可序列化的类型）。 */
export interface ServiceUsage {
  service: string;
  pid: number | null;
  /** CPU 占用率 0-100（按核心数归一）；null=该服务尚未完成首次采样。 */
  cpuPercent: number | null;
  /** 常驻内存 RSS 字节数。 */
  memoryBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  /** 事件循环延迟均值（毫秒）。 */
  eventLoopLagMs: number | null;
  uptimeSeconds: number | null;
  /** 最近上报时间。 */
  reportedAt: Date;
}

/**
 * 写入本进程的占用水位（每个服务只保留最新一行，ON CONFLICT 覆盖）。
 *
 * 用 rawPrepare 绕过查询计时，避免观测写入污染业务查询指标。
 * 表不存在（迁移未应用）时静默跳过，不影响观测循环与业务。
 */
export function reportServiceUsage(
  rawDb: Database.Database,
  service: string,
  stats: ProcessStats,
): void {
  try {
    const prepare = rawPrepare(rawDb);
    prepare(
      `INSERT INTO ${SERVICE_METRICS_TABLE}
         (service, pid, cpu_percent, memory_bytes, heap_used_bytes, heap_total_bytes,
          eventloop_lag_ms, uptime_seconds, reported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(service) DO UPDATE SET
         pid = excluded.pid,
         cpu_percent = excluded.cpu_percent,
         memory_bytes = excluded.memory_bytes,
         heap_used_bytes = excluded.heap_used_bytes,
         heap_total_bytes = excluded.heap_total_bytes,
         eventloop_lag_ms = excluded.eventloop_lag_ms,
         uptime_seconds = excluded.uptime_seconds,
         reported_at = excluded.reported_at`,
    ).run(
      service,
      stats.pid,
      stats.cpuPercent,
      stats.rssBytes,
      stats.heapUsedBytes,
      stats.heapTotalBytes,
      stats.eventLoopLagMs,
      Math.floor(stats.uptimeSeconds),
      // drizzle 的 timestamp 模式以「Unix 秒」存储，这里必须同口径。
      Math.floor(Date.now() / 1000),
    );
  } catch (err) {
    logger.debug('service_usage_report_failed', {
      service,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** 读取全部服务的最新占用（按 service 排序）。表不存在时返回空数组。 */
export function readServiceUsage(rawDb: Database.Database): ServiceUsage[] {
  try {
    const prepare = rawPrepare(rawDb);
    const rows = prepare(
      `SELECT service, pid, cpu_percent, memory_bytes, heap_used_bytes,
              heap_total_bytes, eventloop_lag_ms, uptime_seconds, reported_at
       FROM ${SERVICE_METRICS_TABLE}
       ORDER BY service`,
    ).all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      service: String(r.service),
      pid: numOrNull(r.pid),
      cpuPercent: numOrNull(r.cpu_percent),
      memoryBytes: numOrNull(r.memory_bytes),
      heapUsedBytes: numOrNull(r.heap_used_bytes),
      heapTotalBytes: numOrNull(r.heap_total_bytes),
      eventLoopLagMs: numOrNull(r.eventloop_lag_ms),
      uptimeSeconds: numOrNull(r.uptime_seconds),
      // reported_at 以 Unix 秒存储，Date 需要毫秒。
      reportedAt: new Date((numOrNull(r.reported_at) ?? 0) * 1000),
    }));
  } catch (err) {
    logger.debug('service_usage_read_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
