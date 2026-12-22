/**
 * 运行监控历史趋势样本（observability_samples）读写与按留存天数自动清理。
 *
 * 采用自建表（CREATE TABLE IF NOT EXISTS）+ rawPrepare 绕过业务慢查询统计：
 * - 零迁移门槛，现有 SQLite 库升级即可使用；
 * - 单条记录约 100 字节，5 分钟采样保留 365 天仅约 10 MB；
 * - 读写均 best-effort，观测失败绝不影响业务主路径。
 */
import type Database from 'better-sqlite3';
import { createLogger } from '@cncopy/shared';
import { rawPrepare } from './sqlite';

const logger = createLogger('observability');

export const OBSERVABILITY_SAMPLES_TABLE = 'observability_samples';

export interface ObservabilitySample {
  service: string;
  sampledAt: string;
  rssBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
  arrayBuffersBytes: number | null;
  cgroupUsedBytes: number | null;
  cgroupLimitBytes: number | null;
  cpuSingleCorePercent: number | null;
  cpuPercent: number | null;
  eldP95Ms: number | null;
  eldP99Ms: number | null;
  eluPercent: number | null;
  walBytes: number | null;
}

const initializedDbs = new WeakSet<Database.Database>();
const lastPruneAtByDb = new WeakMap<Database.Database, number>();
const PRUNE_COOLDOWN_MS = 60 * 60 * 1000;

function ensureSamplesTable(rawDb: Database.Database): void {
  if (initializedDbs.has(rawDb)) return;
  const prepare = rawPrepare(rawDb);
  prepare(
    `CREATE TABLE IF NOT EXISTS ${OBSERVABILITY_SAMPLES_TABLE} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service TEXT NOT NULL,
      sampled_at INTEGER NOT NULL,
      rss_bytes INTEGER,
      heap_used_bytes INTEGER,
      heap_total_bytes INTEGER,
      external_bytes INTEGER,
      array_buffers_bytes INTEGER,
      cgroup_used_bytes INTEGER,
      cgroup_limit_bytes INTEGER,
      cpu_single_core_percent REAL,
      cpu_percent REAL,
      eld_p95_ms REAL,
      eld_p99_ms REAL,
      elu_percent REAL,
      wal_bytes INTEGER
    )`,
  ).run();
  prepare(
    `CREATE INDEX IF NOT EXISTS observability_samples_service_time_idx
     ON ${OBSERVABILITY_SAMPLES_TABLE} (service, sampled_at)`,
  ).run();
  initializedDbs.add(rawDb);
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapRow(r: Record<string, unknown>): ObservabilitySample {
  return {
    service: String(r.service),
    sampledAt: new Date((numOrNull(r.sampled_at) ?? 0) * 1000).toISOString(),
    rssBytes: numOrNull(r.rss_bytes),
    heapUsedBytes: numOrNull(r.heap_used_bytes),
    heapTotalBytes: numOrNull(r.heap_total_bytes),
    externalBytes: numOrNull(r.external_bytes),
    arrayBuffersBytes: numOrNull(r.array_buffers_bytes),
    cgroupUsedBytes: numOrNull(r.cgroup_used_bytes),
    cgroupLimitBytes: numOrNull(r.cgroup_limit_bytes),
    cpuSingleCorePercent: numOrNull(r.cpu_single_core_percent),
    cpuPercent: numOrNull(r.cpu_percent),
    eldP95Ms: numOrNull(r.eld_p95_ms),
    eldP99Ms: numOrNull(r.eld_p99_ms),
    eluPercent: numOrNull(r.elu_percent),
    walBytes: numOrNull(r.wal_bytes),
  };
}

export interface RecordSampleInput {
  service: string;
  rssBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
  arrayBuffersBytes: number | null;
  cgroupUsedBytes: number | null;
  cgroupLimitBytes: number | null;
  cpuSingleCorePercent: number | null;
  cpuPercent: number | null;
  eldP95Ms: number | null;
  eldP99Ms: number | null;
  eluPercent: number | null;
  walBytes: number | null;
  retentionDays?: number;
}

/** 写入一条趋势样本，并按留存天数（每小时最多一次）自动清理过期记录。 */
export function recordObservabilitySample(
  rawDb: Database.Database,
  input: RecordSampleInput,
): void {
  try {
    ensureSamplesTable(rawDb);
    const prepare = rawPrepare(rawDb);
    const nowSec = Math.floor(Date.now() / 1000);
    prepare(
      `INSERT INTO ${OBSERVABILITY_SAMPLES_TABLE} (
         service, sampled_at, rss_bytes, heap_used_bytes, heap_total_bytes,
         external_bytes, array_buffers_bytes, cgroup_used_bytes, cgroup_limit_bytes,
         cpu_single_core_percent, cpu_percent, eld_p95_ms, eld_p99_ms, elu_percent, wal_bytes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.service,
      nowSec,
      input.rssBytes,
      input.heapUsedBytes,
      input.heapTotalBytes,
      input.externalBytes,
      input.arrayBuffersBytes,
      input.cgroupUsedBytes,
      input.cgroupLimitBytes,
      input.cpuSingleCorePercent,
      input.cpuPercent,
      input.eldP95Ms,
      input.eldP99Ms,
      input.eluPercent,
      input.walBytes,
    );

    const nowMs = Date.now();
    const lastPrune = lastPruneAtByDb.get(rawDb) ?? 0;
    if (nowMs - lastPrune >= PRUNE_COOLDOWN_MS) {
      lastPruneAtByDb.set(rawDb, nowMs);
      const days = Math.max(1, Math.min(365, Math.floor(input.retentionDays ?? 30)));
      const cutoffSec = nowSec - days * 86_400;
      prepare(
        `DELETE FROM ${OBSERVABILITY_SAMPLES_TABLE} WHERE sampled_at < ?`,
      ).run(cutoffSec);
    }
  } catch (err) {
    logger.debug('observability_sample_record_failed', {
      service: input.service,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** 按时间窗口读取单个服务的历史趋势样本（按时间升序；超限时均匀降采样以保护前端渲染）。 */
export function readObservabilityHistory(
  rawDb: Database.Database,
  opts: { service: string; sinceSec: number; maxPoints?: number },
): ObservabilitySample[] {
  try {
    ensureSamplesTable(rawDb);
    const prepare = rawPrepare(rawDb);
    const rows = prepare(
      `SELECT service, sampled_at, rss_bytes, heap_used_bytes, heap_total_bytes,
              external_bytes, array_buffers_bytes, cgroup_used_bytes, cgroup_limit_bytes,
              cpu_single_core_percent, cpu_percent, eld_p95_ms, eld_p99_ms, elu_percent, wal_bytes
       FROM ${OBSERVABILITY_SAMPLES_TABLE}
       WHERE service = ? AND sampled_at >= ?
       ORDER BY sampled_at ASC`,
    ).all(opts.service, Math.floor(opts.sinceSec)) as Array<Record<string, unknown>>;

    const mapped = rows.map(mapRow);
    const maxPoints = opts.maxPoints ?? 240;
    if (mapped.length <= maxPoints) return mapped;

    // 保留首尾并按步长均匀抽样，避免 30 天高密度样本拖慢图表。
    const step = (mapped.length - 1) / (maxPoints - 1);
    const sampled: ObservabilitySample[] = [];
    for (let i = 0; i < maxPoints; i++) {
      sampled.push(mapped[Math.round(i * step)]!);
    }
    return sampled;
  } catch (err) {
    logger.debug('observability_history_read_failed', {
      service: opts.service,
      error: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

/** 读取指定服务最新一条完整样本（含 P95/P99/ELU/external/ArrayBuffers/cgroup/WAL）。 */
export function readLatestObservabilitySample(
  rawDb: Database.Database,
  service: string,
): ObservabilitySample | null {
  try {
    ensureSamplesTable(rawDb);
    const prepare = rawPrepare(rawDb);
    const row = prepare(
      `SELECT service, sampled_at, rss_bytes, heap_used_bytes, heap_total_bytes,
              external_bytes, array_buffers_bytes, cgroup_used_bytes, cgroup_limit_bytes,
              cpu_single_core_percent, cpu_percent, eld_p95_ms, eld_p99_ms, elu_percent, wal_bytes
       FROM ${OBSERVABILITY_SAMPLES_TABLE}
       WHERE service = ?
       ORDER BY sampled_at DESC
       LIMIT 1`,
    ).get(service) as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  } catch {
    return null;
  }
}
