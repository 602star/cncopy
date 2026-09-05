/**
 * 结构化观测快照：把 prom-client registry 聚合为后台可读的 JSON，
 * 供 admin 的「可观测性」页面直接展示（不依赖 Prometheus 抓取）。
 *
 * 只做读操作，不触碰 DB；大表行数/DB 文件大小由后台采样循环已写入 gauge，
 * 这里直接读注册表即可。
 */
import { getRegistry } from './registry';
import { slowQueryThresholdMs } from './threshold';

interface MetricValue {
  value: number;
  labels: Record<string, string | number>;
  metricName?: string;
}

interface JsonMetric {
  name: string;
  help: string;
  type: string;
  values: MetricValue[];
  aggregator?: string;
}

function labelKey(labels: Record<string, string | number>, exclude: string[] = []): string {
  const entries = Object.entries(labels)
    .filter(([k]) => !exclude.includes(k))
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.map(([k, v]) => `${k}=${v}`).join(',');
}

/** 聚合 counter（sum）为一个 Map<标签串, 数值>。 */
function counterSeries(
  json: JsonMetric[],
  name: string,
  exclude: string[] = [],
): Record<string, number> {
  const metric = json.find((m) => m.name === name);
  if (!metric) return {};
  const out: Record<string, number> = {};
  for (const v of metric.values) {
    out[labelKey(v.labels, exclude)] = v.value;
  }
  return out;
}

/** 读 gauge 最新值，按标签键索引。 */
function gaugeSeries(
  json: JsonMetric[],
  name: string,
  exclude: string[] = [],
): Record<string, number> {
  const metric = json.find((m) => m.name === name);
  if (!metric) return {};
  const out: Record<string, number> = {};
  for (const v of metric.values) {
    out[labelKey(v.labels, exclude)] = v.value;
  }
  return out;
}

/** histogram 的 sum / count（跨标签累加），用于平均延迟计算。 */
function histogramAgg(json: JsonMetric[], name: string): { sum: number; count: number } {
  const metric = json.find((m) => m.name === name);
  if (!metric) return { sum: 0, count: 0 };
  let sum = 0;
  let count = 0;
  for (const v of metric.values) {
    const isSum = v.metricName?.endsWith('_sum');
    const isCount = v.metricName?.endsWith('_count');
    // prom-client JSON 里 histogram 的 values 有 sum/count，也有 bucket（带 le 标签）。
    if (isSum) sum += v.value;
    else if (isCount) count += v.value;
  }
  return { sum, count };
}

export interface ObservabilitySnapshot {
  /** 慢查询阈值（毫秒，settings 表热更新）。 */
  slowQueryThresholdMs: number;
  /** SQLite 查询量（按操作类型 SELECT/INSERT/UPDATE/DELETE…）。 */
  sqliteQueries: { op: string; total: number }[];
  /** SQLite 慢查询总量（按操作类型）。 */
  sqliteSlowQueries: { op: string; total: number }[];
  /** SQLite 锁竞争次数（按操作类型）。 */
  sqliteLocks: { op: string; total: number }[];
  /** SQLite 查询平均延迟（毫秒，histogram sum/count 推导）。 */
  sqliteAvgQueryMs: number;
  /** 大表行数（下载事件/会话/审计/系统日志/网关指标/发布…）。 */
  tableRows: { table: string; rows: number }[];
  /** DB 文件大小（main/wal/shm，按服务）。 */
  dbSizeBytes: { service: string; file: string; bytes: number }[];
  /** HTTP 请求总量（按 method/route/status 聚合前若干）。 */
  httpRequests: { service: string; method: string; route: string; status: string; total: number }[];
  /** HTTP 请求平均延迟（毫秒）。 */
  httpAvgMs: number;
  /** 内存水位：限流键/站点缓存/事件缓冲。 */
  gauges: { name: string; value: number }[];
}

/** 从 prom-client registry 生成结构化快照（admin 页面用）。 */
export async function observabilitySnapshot(): Promise<ObservabilitySnapshot> {
  const json = (await getRegistry().getMetricsAsJSON()) as unknown as JsonMetric[];

  // SQLite 查询量/慢查询/锁竞争：按 op 聚合。
  const queries = counterSeries(json, 'cncopy_sqlite_queries_total', ['service']);
  const slow = counterSeries(json, 'cncopy_sqlite_slow_queries_total', ['service']);
  const locks = counterSeries(json, 'cncopy_sqlite_locked_total', ['service']);

  const ops = new Set<string>([...Object.keys(queries), ...Object.keys(slow), ...Object.keys(locks)]);
  const sqliteQueries = [...ops]
    .map((op) => ({ op: stripPrefix(op, 'op='), total: queries[op] ?? 0 }))
    .sort((a, b) => b.total - a.total);
  const sqliteSlowQueries = [...ops]
    .filter((op) => (slow[op] ?? 0) > 0)
    .map((op) => ({ op: stripPrefix(op, 'op='), total: slow[op] ?? 0 }))
    .sort((a, b) => b.total - a.total);
  const sqliteLocks = [...ops]
    .filter((op) => (locks[op] ?? 0) > 0)
    .map((op) => ({ op: stripPrefix(op, 'op='), total: locks[op] ?? 0 }))
    .sort((a, b) => b.total - a.total);

  const qDur = histogramAgg(json, 'cncopy_sqlite_query_duration_seconds');
  const httpDur = histogramAgg(json, 'cncopy_http_request_duration_seconds');

  // 大表行数：service 标签排除，只取第一个服务的值（admin 进程自己的）。
  const rowsSeries = gaugeSeries(json, 'cncopy_sqlite_table_rows', ['service']);
  const tableRows = Object.entries(rowsSeries)
    .map(([table, rows]) => ({ table: stripPrefix(table, 'table='), rows }))
    .sort((a, b) => b.rows - a.rows);

  // DB 文件大小：带 service/file 标签。
  const dbSizeSeries = gaugeSeries(json, 'cncopy_sqlite_db_size_bytes');
  const dbSizeBytes = Object.entries(dbSizeSeries).map(([key, bytes]) => {
    const labels: Record<string, string> = {};
    for (const part of key.split(',')) {
      const [k, v] = part.split('=');
      if (k && v !== undefined) labels[k] = v;
    }
    return { service: labels.service ?? '', file: labels.file ?? '', bytes };
  });

  // HTTP 请求总量。
  const httpSeries = counterSeries(json, 'cncopy_http_requests_total');
  const httpRequests = Object.entries(httpSeries)
    .map(([key, total]) => {
      const labels: Record<string, string> = {};
      for (const part of key.split(',')) {
        const [k, v] = part.split('=');
        if (k && v !== undefined) labels[k] = v;
      }
      return {
        service: labels.service ?? '',
        method: labels.method ?? '',
        route: labels.route ?? '',
        status: labels.status ?? '',
        total,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 40);

  // 内存水位。
  const gauges = [
    { name: 'rate_limit_keys', value: sumGauge(gaugeSeries(json, 'cncopy_rate_limit_keys')) },
    { name: 'site_cache_entries', value: sumGauge(gaugeSeries(json, 'cncopy_site_cache_entries')) },
    { name: 'event_buffer_depth', value: sumGauge(gaugeSeries(json, 'cncopy_event_buffer_depth')) },
  ];

  return {
    slowQueryThresholdMs: slowQueryThresholdMs(),
    sqliteQueries,
    sqliteSlowQueries,
    sqliteLocks,
    sqliteAvgQueryMs: qDur.count > 0 ? (qDur.sum / qDur.count) * 1000 : 0,
    tableRows,
    dbSizeBytes,
    httpRequests,
    httpAvgMs: httpDur.count > 0 ? (httpDur.sum / httpDur.count) * 1000 : 0,
    gauges,
  };
}

function sumGauge(series: Record<string, number>): number {
  return Object.values(series).reduce((a, b) => a + b, 0);
}

/** 去掉 labelKey 里的前缀（如 `op=SELECT` → `SELECT`）。 */
function stripPrefix(key: string, prefix: string): string {
  return key.startsWith(prefix) ? key.slice(prefix.length) : key;
}
