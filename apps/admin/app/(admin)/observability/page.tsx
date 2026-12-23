'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, Skeleton } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';
import type { SqliteReport } from '@/lib/sqlite-monitor';
import { SqlitePanel } from './SqlitePanel';
import { TrendCard, TrendZoomModal, type TrendSeries } from './TrendCard';

type TabKey = 'runtime' | 'sqlite' | 'http' | 'tasks' | 'backup';
type ProcessView = 'admin' | 'web' | 'both';
type WindowKey = '1h' | '6h' | '24h' | '7d' | '30d';

interface ServiceUsage {
  service: string;
  pid: number | null;
  cpuPercent: number | null;
  memoryBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  eventLoopLagMs: number | null;
  uptimeSeconds: number | null;
  reportedAt: string;
}

interface ObservabilitySample {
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

interface ContainerMemoryInfo {
  source: 'cgroup_v2' | 'cgroup_v1' | 'unavailable';
  usedBytes: number | null;
  limitBytes: number | null;
  usagePercent: number | null;
  sampledAt: string;
}

interface RuntimeHostInfo {
  nodeVersion: string;
  platform: string;
  arch: string;
  hostname: string;
  nodeEnv: string;
  startedAt: string;
  cpuCores: number;
  cpuModel: string | null;
  loadAvg: [number, number, number];
  hostMemTotalBytes: number;
  hostMemUsedBytes: number;
  hostMemFreeBytes: number;
  hostMemUsagePercent: number;
}

interface CurrentProcessStats {
  pid: number;
  cpuPercent: number | null;
  cpuSingleCorePercent: number | null;
  rssBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
  arrayBuffersBytes: number | null;
  eventLoopLagMs: number | null;
  eventLoopLagP95Ms: number | null;
  eventLoopLagP99Ms: number | null;
  eventLoopUtilization: number | null;
  uptimeSeconds: number;
  nodeVersion: string | null;
  cores: number;
}

interface JobHeartbeat {
  job_key: string;
  raw_status: string;
  display_status: 'timeout' | 'failed' | 'stale' | 'running' | 'healthy' | 'unknown';
  stale: boolean;
  last_started_at: string | null;
  last_finished_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  failure_streak: number;
  expected_interval_sec: number;
  max_runtime_sec: number;
  last_duration_ms: number | null;
  last_error: string | null;
  updated_at: string;
}

interface LogSinkStats {
  queueDepth: number;
  capacity: number;
  enqueuedTotal: number;
  writtenTotal: number;
  droppedTotal: number;
  writeFailuresTotal: number;
  lastFlushAt: string | null;
  lastError: string | null;
}

interface ObsSnapshot {
  sqlite: SqliteReport | null;
  analytics: SqliteReport | null;
  slowQueryThresholdMs: number;
  sqliteQueries: { op: string; total: number }[];
  sqliteSlowQueries: { op: string; total: number }[];
  sqliteLocks: { op: string; total: number }[];
  sqliteAvgQueryMs: number;
  tableRows: { table: string; rows: number }[];
  dbSizeBytes: { service: string; file: string; bytes: number }[];
  httpRequests: { service: string; method: string; route: string; status: string; total: number }[];
  httpAvgMs: number;
  services: ServiceUsage[];
  sampledAt: string;
  container: ContainerMemoryInfo;
  runtime: RuntimeHostInfo;
  currentProcess: CurrentProcessStats;
  heartbeats: JobHeartbeat[];
  logSink: LogSinkStats;
  config: {
    sampleIntervalMinutes: number;
    retentionDays: number;
    defaultProcess: ProcessView;
    window: WindowKey;
  };
  history: {
    admin: ObservabilitySample[];
    web: ObservabilitySample[];
  };
  latestSamples: {
    admin: ObservabilitySample | null;
    web: ObservabilitySample | null;
  };
  backupConfig: {
    enabled: boolean;
    intervalHours: number;
    retentionDays: number;
    fullEnabled: boolean;
    fullIntervalHours: number;
    auditRetentionDays: number;
    downloadEventRetentionDays: number;
    downloadSessionRetentionDays: number;
  };
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'runtime', label: '应用自身 & 容器' },
  { key: 'sqlite', label: 'SQLite 数据库' },
  { key: 'http', label: '请求分析 (API)' },
  { key: 'tasks', label: '采集任务 & 队列自监控' },
  { key: 'backup', label: '备份与维护' },
];

const WINDOWS: Array<{ key: WindowKey; label: string }> = [
  { key: '1h', label: '1 小时' },
  { key: '6h', label: '6 小时' },
  { key: '24h', label: '24 小时' },
  { key: '7d', label: '7 天' },
  { key: '30d', label: '30 天' },
];

const SERVICE_LABEL: Record<string, string> = {
  web: '前台 Web',
  admin: '后台 Admin',
};

const TABLE_LABEL: Record<string, string> = {
  download_events: '下载事件',
  download_sessions: '下载会话',
  audit_logs: '审计日志',
  system_logs: '系统日志',
  gateway_metrics: '网关指标',
  releases: '发布',
  release_assets: '发布资产',
  sync_jobs: '同步任务',
};

const OP_LABEL: Record<string, string> = {
  SELECT: '查询',
  INSERT: '写入',
  UPDATE: '更新',
  DELETE: '删除',
  PRAGMA: 'PRAGMA',
  CREATE: '建表',
  DROP: '删表',
  ALTER: '改表',
  OTHER: '其他',
};

function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  if (n === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function bytesToMiB(n: number | null | undefined): number | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  return n / (1024 * 1024);
}

function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0';
  return n.toLocaleString('zh-CN');
}

const HEARTBEAT_STATUS: Record<
  JobHeartbeat['display_status'],
  { label: string; variant: 'success' | 'warning' | 'danger' | 'default' }
> = {
  healthy: { label: '正常', variant: 'success' },
  running: { label: '运行中', variant: 'default' },
  stale: { label: '超期', variant: 'warning' },
  failed: { label: '失败', variant: 'danger' },
  timeout: { label: '超时', variant: 'danger' },
  unknown: { label: '未知', variant: 'default' },
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
}

function formatUptimeLong(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const totalMins = Math.floor(seconds / 60);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `${days} 天 ${hours} 小时 ${mins} 分`;
  if (hours > 0) return `${hours} 小时 ${mins} 分`;
  if (mins > 0) return `${mins} 分钟`;
  return `${Math.floor(seconds)} 秒`;
}

function formatAgo(ts: string | null | undefined): { text: string; stale: boolean } {
  if (!ts) return { text: '—', stale: true };
  const diff = Date.now() - new Date(ts).getTime();
  if (!Number.isFinite(diff)) return { text: '—', stale: true };
  const secs = Math.max(0, Math.floor(diff / 1000));
  const stale = secs > 180;
  if (secs < 60) return { text: `${secs} 秒前`, stale };
  const mins = Math.floor(secs / 60);
  if (mins < 60) return { text: `${mins} 分钟前`, stale };
  return { text: `${Math.floor(mins / 60)} 小时前`, stale };
}

function ratioMeta(pct: number): { barClass: string; textClass: string; label: string } {
  if (pct >= 85) {
    return {
      barClass: 'bg-[var(--color-danger)]',
      textClass: 'text-[var(--color-danger)]',
      label: '偏高',
    };
  }
  if (pct >= 70) {
    return {
      barClass: 'bg-[var(--color-warning)]',
      textClass: 'text-[var(--color-warning)]',
      label: '注意',
    };
  }
  return {
    barClass: 'bg-[var(--color-primary)]',
    textClass: 'text-[var(--color-foreground)]',
    label: '正常',
  };
}

interface ResolvedProcessMetrics {
  service: 'admin' | 'web';
  label: string;
  pid: number | null;
  rssBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  externalBytes: number | null;
  arrayBuffersBytes: number | null;
  eldP95Ms: number | null;
  eldP99Ms: number | null;
  eluPercent: number | null;
  cpuSingleCorePercent: number | null;
  uptimeSeconds: number | null;
  reportedAt: string | null;
  history: ObservabilitySample[];
}

function resolveProcess(data: ObsSnapshot, service: 'admin' | 'web'): ResolvedProcessMetrics {
  const svc = data.services.find((s) => s.service === service);
  const latest = data.latestSamples[service];
  const isAdmin = service === 'admin';
  const cur = isAdmin ? data.currentProcess : null;
  const cores = data.runtime.cpuCores || 1;
  const fallbackSingleCpu =
    svc?.cpuPercent !== null && svc?.cpuPercent !== undefined
      ? Math.round(svc.cpuPercent * cores * 10) / 10
      : null;

  return {
    service,
    label: SERVICE_LABEL[service] ?? service,
    pid: cur?.pid ?? svc?.pid ?? null,
    rssBytes: cur?.rssBytes ?? svc?.memoryBytes ?? latest?.rssBytes ?? null,
    heapUsedBytes: cur?.heapUsedBytes ?? svc?.heapUsedBytes ?? latest?.heapUsedBytes ?? null,
    heapTotalBytes: cur?.heapTotalBytes ?? svc?.heapTotalBytes ?? latest?.heapTotalBytes ?? null,
    externalBytes: cur?.externalBytes ?? latest?.externalBytes ?? null,
    arrayBuffersBytes: cur?.arrayBuffersBytes ?? latest?.arrayBuffersBytes ?? null,
    eldP95Ms: cur?.eventLoopLagP95Ms ?? latest?.eldP95Ms ?? svc?.eventLoopLagMs ?? null,
    eldP99Ms: cur?.eventLoopLagP99Ms ?? latest?.eldP99Ms ?? null,
    eluPercent: cur?.eventLoopUtilization ?? latest?.eluPercent ?? null,
    cpuSingleCorePercent:
      cur?.cpuSingleCorePercent ?? latest?.cpuSingleCorePercent ?? fallbackSingleCpu,
    uptimeSeconds: cur?.uptimeSeconds ?? svc?.uptimeSeconds ?? null,
    reportedAt: svc?.reportedAt ?? latest?.sampledAt ?? (isAdmin ? data.sampledAt : null),
    history: data.history[service] ?? [],
  };
}

function buildTrendSeries(
  proc: ResolvedProcessMetrics,
  fallbackWalBytes: number | null,
  sampledAt: string,
): TrendSeries[] {
  const hist = proc.history;
  const toPoints = (getter: (s: ObservabilitySample) => number | null) =>
    hist
      .map((s) => {
        const value = getter(s);
        return value === null ? null : { at: s.sampledAt, value };
      })
      .filter((p): p is { at: string; value: number } => p !== null);

  const rssPoints = toPoints((s) => bytesToMiB(s.rssBytes));
  if (rssPoints.length === 0 && proc.rssBytes !== null) {
    rssPoints.push({ at: sampledAt, value: bytesToMiB(proc.rssBytes)! });
  }

  const eldPoints = toPoints((s) => s.eldP95Ms);
  if (eldPoints.length === 0 && proc.eldP95Ms !== null) {
    eldPoints.push({ at: sampledAt, value: proc.eldP95Ms });
  }

  const cpuPoints = toPoints((s) => s.cpuSingleCorePercent);
  if (cpuPoints.length === 0 && proc.cpuSingleCorePercent !== null) {
    cpuPoints.push({ at: sampledAt, value: proc.cpuSingleCorePercent });
  }

  const walPoints = toPoints((s) => bytesToMiB(s.walBytes));
  if (walPoints.length === 0 && fallbackWalBytes !== null) {
    walPoints.push({ at: sampledAt, value: bytesToMiB(fallbackWalBytes)! });
  }

  return [
    { title: 'Node RSS 趋势', unit: 'MiB', color: '#2563eb', points: rssPoints, decimals: 2 },
    { title: 'Event Loop P95', unit: 'ms', color: '#d97706', points: eldPoints, decimals: 2 },
    { title: '进程 CPU (单核%)', unit: '%', color: '#16a34a', points: cpuPoints, decimals: 1 },
    { title: 'SQLite WAL 体积', unit: 'MiB', color: '#7c3aed', points: walPoints, decimals: 2 },
  ];
}

function ProcessKpiGrid({
  proc,
  container,
}: {
  proc: ResolvedProcessMetrics;
  container: ContainerMemoryInfo;
}) {
  const containerSub =
    container.source === 'unavailable'
      ? '非容器环境或无 cgroup 读权限'
      : container.limitBytes !== null
        ? `限额 ${formatBytes(container.limitBytes)} · 占比 ${container.usagePercent ?? '—'}%`
        : '容器未配置内存限额 (memory.max = max)';

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
        <p className="text-sm text-[var(--color-muted-foreground)]">进程内存 (RSS)</p>
        <p className="mt-2 font-data text-3xl font-bold tracking-tight text-[var(--color-foreground)]">
          {formatBytes(proc.rssBytes)}
        </p>
        <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
          V8 堆 {formatBytes(proc.heapUsedBytes)} / {formatBytes(proc.heapTotalBytes)}
        </p>
      </div>

      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
        <p className="text-sm text-[var(--color-muted-foreground)]">容器内存 (cgroup)</p>
        <p className="mt-2 font-data text-3xl font-bold tracking-tight text-[var(--color-foreground)]">
          {container.usedBytes !== null ? formatBytes(container.usedBytes) : '—'}
        </p>
        <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">{containerSub}</p>
      </div>

      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
        <p className="text-sm text-[var(--color-muted-foreground)]">事件循环延迟 (ELD P95)</p>
        <p className="mt-2 font-data text-3xl font-bold tracking-tight text-[var(--color-foreground)]">
          {proc.eldP95Ms !== null ? `${proc.eldP95Ms.toFixed(1)} ms` : '—'}
        </p>
        <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
          P99: {proc.eldP99Ms !== null ? `${proc.eldP99Ms.toFixed(2)} ms` : '—'} · ELU:{' '}
          {proc.eluPercent !== null ? `${proc.eluPercent.toFixed(1)}%` : '—'}
        </p>
      </div>

      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
        <p className="text-sm text-[var(--color-muted-foreground)]">进程 CPU (单核基准)</p>
        <p className="mt-2 font-data text-3xl font-bold tracking-tight text-[var(--color-foreground)]">
          {proc.cpuSingleCorePercent !== null ? `${proc.cpuSingleCorePercent.toFixed(1)}%` : '—'}
        </p>
        <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
          运行时长 {formatUptimeLong(proc.uptimeSeconds)} · PID {proc.pid ?? '—'}
        </p>
      </div>
    </div>
  );
}

export default function ObservabilityPage() {
  const [data, setData] = useState<ObsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('runtime');
  const [windowKey, setWindowKey] = useState<WindowKey>('1h');
  const [processView, setProcessView] = useState<ProcessView | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [zoomSeries, setZoomSeries] = useState<TrendSeries | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiGet<ObsSnapshot>(`/api/observability?window=${windowKey}`, {
        toast: false,
      });
      setData(d);
      setProcessView((prev) => prev ?? d.config.defaultProcess);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [windowKey]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => void load(), 10_000);
    return () => clearInterval(timer);
  }, [autoRefresh, load]);

  const activeProcessView: ProcessView = processView ?? data?.config.defaultProcess ?? 'admin';

  const adminProc = useMemo(() => (data ? resolveProcess(data, 'admin') : null), [data]);
  const webProc = useMemo(() => (data ? resolveProcess(data, 'web') : null), [data]);
  const primaryProc = activeProcessView === 'web' ? webProc : adminProc;

  const totalQueries = (data?.sqliteQueries ?? []).reduce((a, b) => a + b.total, 0);
  const totalSlow = (data?.sqliteSlowQueries ?? []).reduce((a, b) => a + b.total, 0);
  const totalLocks = (data?.sqliteLocks ?? []).reduce((a, b) => a + b.total, 0);
  const totalHttp = (data?.httpRequests ?? []).reduce((a, b) => a + b.total, 0);
  const totalHttp5xx = (data?.httpRequests ?? [])
    .filter((r) => r.status.startsWith('5'))
    .reduce((a, b) => a + b.total, 0);

  const sampleStatus = formatAgo(data?.sampledAt);

  return (
    <div className="space-y-6">
      {/* 顶部标题栏 */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--color-foreground)]">
              运行监控
            </h1>
            {data && (
              <Badge variant={sampleStatus.stale ? 'warning' : 'success'}>
                {sampleStatus.stale ? '采样延迟' : '采集正常'}
              </Badge>
            )}
          </div>
          <p className="mt-1 font-data text-xs text-[var(--color-muted-foreground)]">
            {data
              ? `实例 ${data.runtime.hostname} · 采集间隔 ${data.config.sampleIntervalMinutes} 分钟 · 指标保留 ${data.config.retentionDays} 天 · 最近采样: ${formatDateTime(data.sampledAt)}`
              : '正在读取实时观测快照…'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-card-background)] p-0.5 text-xs">
            {WINDOWS.map((w) => (
              <button
                key={w.key}
                type="button"
                onClick={() => setWindowKey(w.key)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  windowKey === w.key
                    ? 'bg-[var(--color-primary)] text-[var(--color-primary-foreground)]'
                    : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            刷新
          </Button>
          <Button
            variant={autoRefresh ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setAutoRefresh((v) => !v)}
          >
            {autoRefresh ? '自动刷新：开' : '自动刷新：关'}
          </Button>
          <Link
            href="/settings#observability-settings"
            className="inline-flex items-center rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 text-xs font-medium text-[var(--color-muted-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]"
          >
            监控设置
          </Link>
        </div>
      </div>

      {/* 5 个功能标签页 */}
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              tab === t.key
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-foreground)] shadow-sm'
                : 'border border-[var(--color-border)] bg-[var(--color-card-background)] text-[var(--color-foreground)] hover:bg-[var(--color-border)]/60'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <Card>
          <p className="text-sm text-[var(--color-danger)]">加载失败：{error}</p>
        </Card>
      )}

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Card key={i}>
                <Skeleton variant="text" width="6rem" />
                <Skeleton variant="title" width="5rem" height="2rem" />
              </Card>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} variant="card" height="10rem" />
            ))}
          </div>
        </div>
      ) : null}

      {/* Tab 1: 应用自身 & 容器 */}
      {data && tab === 'runtime' && adminProc && webProc && primaryProc && (
        <div className="space-y-5">
          {/* 多进程视角切换条 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-card-background)] p-1 text-xs">
              {(
                [
                  ['admin', '后台 Admin'],
                  ['web', '前台 Web'],
                  ['both', '同时对比'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProcessView(key)}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    activeProcessView === key
                      ? 'bg-[var(--color-foreground)] text-[var(--color-background)]'
                      : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="font-data text-xs text-[var(--color-muted-foreground)]">
              当前视角：
              {activeProcessView === 'both'
                ? '后台 Admin + 前台 Web 同屏对比'
                : `${primaryProc.label}（PID ${primaryProc.pid ?? '—'}）`}
            </span>
          </div>

          {activeProcessView === 'both' ? (
            <div className="space-y-6">
              {[adminProc, webProc].map((proc) => {
                const trends = buildTrendSeries(
                  proc,
                  data.sqlite?.wal ?? null,
                  data.sampledAt,
                );
                const ago = formatAgo(proc.reportedAt);
                return (
                  <div key={proc.service} className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-[var(--color-foreground)]">
                        {proc.label}
                      </h2>
                      <Badge variant={ago.stale ? 'warning' : 'success'}>
                        {proc.reportedAt ? `最近上报 ${ago.text}` : '等待上报'}
                      </Badge>
                    </div>
                    <ProcessKpiGrid proc={proc} container={data.container} />
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {trends.map((series) => (
                        <TrendCard
                          key={`${proc.service}-${series.title}`}
                          series={{ ...series, title: `${proc.label} · ${series.title}` }}
                          onZoom={setZoomSeries}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <ProcessKpiGrid proc={primaryProc} container={data.container} />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {buildTrendSeries(primaryProc, data.sqlite?.wal ?? null, data.sampledAt).map(
                  (series) => (
                    <TrendCard key={series.title} series={series} onZoom={setZoomSeries} />
                  ),
                )}
              </div>
            </>
          )}

          {/* 底部双栏：内存口径区分 + 运行时与宿主信息 */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* 左：内存口径区分 */}
            {(() => {
              const hostPct = data.runtime.hostMemUsagePercent;
              const hostStyle = ratioMeta(hostPct);
              const heapPct =
                primaryProc.heapUsedBytes !== null &&
                primaryProc.heapTotalBytes !== null &&
                primaryProc.heapTotalBytes > 0
                  ? Math.round((primaryProc.heapUsedBytes / primaryProc.heapTotalBytes) * 1000) / 10
                  : null;
              const heapStyle = heapPct !== null ? ratioMeta(heapPct) : null;
              return (
                <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-[var(--color-foreground)]">
                      内存口径区分
                    </h2>
                    <span className="text-xs text-[var(--color-muted-foreground)]">
                      进程 / 容器 / 宿主机独立展示
                    </span>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-sm">
                        <span className="text-[var(--color-muted-foreground)]">宿主机内存</span>
                        <span className="font-data font-medium">
                          {formatBytes(data.runtime.hostMemUsedBytes)} /{' '}
                          {formatBytes(data.runtime.hostMemTotalBytes)}{' '}
                          <span className={hostStyle.textClass}>
                            {hostPct.toFixed(1)}% · {hostStyle.label}
                          </span>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-border)]">
                        <div
                          className={`h-full rounded-full ${hostStyle.barClass}`}
                          style={{ width: `${Math.min(100, hostPct)}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-sm">
                        <span className="text-[var(--color-muted-foreground)]">
                          Node V8 堆（{primaryProc.label}）
                        </span>
                        <span className="font-data font-medium">
                          {formatBytes(primaryProc.heapUsedBytes)} /{' '}
                          {formatBytes(primaryProc.heapTotalBytes)}{' '}
                          {heapPct !== null && heapStyle ? (
                            <span className={heapStyle.textClass}>
                              {heapPct.toFixed(1)}% · {heapStyle.label}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-border)]">
                        <div
                          className={`h-full rounded-full ${heapStyle?.barClass ?? 'bg-[var(--color-primary)]'}`}
                          style={{ width: `${Math.min(100, heapPct ?? 0)}%` }}
                        />
                      </div>
                    </div>

                    <dl className="divide-y divide-[var(--color-border)] pt-1 text-sm">
                      <div className="flex items-center justify-between py-2.5">
                        <dt className="text-[var(--color-muted-foreground)]">进程常驻 RSS</dt>
                        <dd className="font-data font-medium">
                          {formatBytes(primaryProc.rssBytes)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className="text-[var(--color-muted-foreground)]">
                          堆外 external / ArrayBuffers
                        </dt>
                        <dd className="font-data font-medium">
                          {formatBytes(primaryProc.externalBytes)} /{' '}
                          {formatBytes(primaryProc.arrayBuffersBytes)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <dt className="text-[var(--color-muted-foreground)]">容器 cgroup 内存</dt>
                        <dd className="font-data font-medium">
                          {data.container.usedBytes !== null
                            ? `${formatBytes(data.container.usedBytes)} / ${
                                data.container.limitBytes !== null
                                  ? formatBytes(data.container.limitBytes)
                                  : '未设上限'
                              }`
                            : '非容器环境'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              );
            })()}

            {/* 右：运行时与宿主信息 */}
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--color-foreground)]">
                  运行时与宿主信息
                </h2>
                <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                  PID {primaryProc.pid ?? '—'}
                </span>
              </div>
              <dl className="divide-y divide-[var(--color-border)] text-sm">
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[var(--color-muted-foreground)]">Node 版本</dt>
                  <dd className="font-data font-medium">{data.runtime.nodeVersion}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[var(--color-muted-foreground)]">操作系统</dt>
                  <dd className="font-data font-medium">
                    {data.runtime.platform} · {data.runtime.arch}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[var(--color-muted-foreground)]">环境 / 主机名</dt>
                  <dd className="font-data font-medium">
                    {data.runtime.nodeEnv} · {data.runtime.hostname}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[var(--color-muted-foreground)]">启动时间</dt>
                  <dd className="font-data font-medium">
                    {formatDateTime(data.runtime.startedAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="shrink-0 text-[var(--color-muted-foreground)]">CPU</dt>
                  <dd className="truncate font-data text-right font-medium">
                    {data.runtime.cpuCores} 核
                    {data.runtime.cpuModel ? ` · ${data.runtime.cpuModel}` : ''}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <dt className="text-[var(--color-muted-foreground)]">宿主负载 (1/5/15m)</dt>
                  <dd className="font-data font-medium">
                    {data.runtime.loadAvg.map((v) => v.toFixed(2)).join(' / ')}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: SQLite 数据库 */}
      {data && tab === 'sqlite' && (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">累计 SQLite 查询</p>
              <p className="mt-1 font-data text-2xl font-bold">{formatNumber(totalQueries)}</p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                平均耗时 {data.sqliteAvgQueryMs.toFixed(2)} ms
              </p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">慢查询计数</p>
              <p className="mt-1 font-data text-2xl font-bold">{formatNumber(totalSlow)}</p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                当前阈值 {data.slowQueryThresholdMs} ms
              </p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">写锁竞争 / 超时</p>
              <p className="mt-1 font-data text-2xl font-bold">{formatNumber(totalLocks)}</p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                主库超时 {data.sqlite?.busy ?? 0} · 统计库超时 {data.analytics?.busy ?? 0}
              </p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">磁盘总占用</p>
              <p className="mt-1 font-data text-2xl font-bold">
                {formatBytes(
                  (data.sqlite?.size ?? 0) +
                    (data.sqlite?.wal ?? 0) +
                    (data.analytics?.size ?? 0) +
                    (data.analytics?.wal ?? 0),
                )}
              </p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                主库 + 统计库（含 WAL）
              </p>
            </Card>
          </div>

          <SqlitePanel
            report={data.sqlite}
            analytics={data.analytics}
            formatBytes={formatBytes}
            tableRows={data.tableRows}
            tableLabels={TABLE_LABEL}
          />

          <Card>
            <h2 className="mb-3 text-base font-semibold">SQL 操作分布与进程文件视图</h2>
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {data.sqliteQueries.map((q) => (
                  <div
                    key={q.op}
                    className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-1.5 text-xs"
                  >
                    <span className="text-[var(--color-muted-foreground)]">
                      {OP_LABEL[q.op] ?? q.op}
                    </span>
                    <span className="ml-2 font-data font-semibold">{formatNumber(q.total)}</span>
                  </div>
                ))}
              </div>

              {data.dbSizeBytes.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                        <th className="pb-2">观测进程</th>
                        <th className="pb-2">文件类型</th>
                        <th className="pb-2 text-right">体积</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {data.dbSizeBytes.map((f) => (
                        <tr key={`${f.service}-${f.file}`}>
                          <td className="py-2">{SERVICE_LABEL[f.service] ?? f.service}</td>
                          <td className="py-2 font-data text-xs">{f.file}</td>
                          <td className="py-2 text-right font-data">{formatBytes(f.bytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Tab 3: 请求分析 (API) */}
      {data && tab === 'http' && (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">累计 HTTP 请求</p>
              <p className="mt-1 font-data text-2xl font-bold">{formatNumber(totalHttp)}</p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">平均响应耗时</p>
              <p className="mt-1 font-data text-2xl font-bold">{data.httpAvgMs.toFixed(1)} ms</p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted-foreground)]">5xx 错误次数</p>
              <p
                className={`mt-1 font-data text-2xl font-bold ${
                  totalHttp5xx > 0 ? 'text-[var(--color-danger)]' : ''
                }`}
              >
                {formatNumber(totalHttp5xx)}
              </p>
            </Card>
          </div>

          <Card>
            <h2 className="mb-3 text-base font-semibold">路由请求统计</h2>
            {data.httpRequests.length === 0 ? (
              <p className="text-sm text-[var(--color-muted-foreground)]">暂无 HTTP 观测记录。</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                      <th className="pb-2">服务</th>
                      <th className="pb-2">方法</th>
                      <th className="pb-2">路由</th>
                      <th className="pb-2">状态码</th>
                      <th className="pb-2 text-right">次数</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {[...data.httpRequests]
                      .sort((a, b) => b.total - a.total)
                      .map((r, idx) => (
                        <tr key={`${r.service}-${r.method}-${r.route}-${r.status}-${idx}`}>
                          <td className="py-2">{SERVICE_LABEL[r.service] ?? r.service}</td>
                          <td className="py-2 font-data text-xs">{r.method}</td>
                          <td className="py-2 font-data text-xs">{r.route}</td>
                          <td className="py-2">
                            <Badge
                              variant={
                                r.status.startsWith('5')
                                  ? 'danger'
                                  : r.status.startsWith('4')
                                    ? 'warning'
                                    : 'success'
                              }
                            >
                              {r.status}
                            </Badge>
                          </td>
                          <td className="py-2 text-right font-data">{formatNumber(r.total)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Tab 4: 采集任务 & 队列自监控 */}
      {data && tab === 'tasks' && (
        <div className="space-y-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-base font-semibold">服务进程在线状态</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                      <th className="pb-2">进程</th>
                      <th className="pb-2">PID</th>
                      <th className="pb-2">RSS</th>
                      <th className="pb-2">CPU</th>
                      <th className="pb-2">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {data.services.map((s) => {
                      const ago = formatAgo(s.reportedAt);
                      return (
                        <tr key={s.service}>
                          <td className="py-2 font-medium">
                            {SERVICE_LABEL[s.service] ?? s.service}
                          </td>
                          <td className="py-2 font-data text-xs">{s.pid ?? '—'}</td>
                          <td className="py-2 font-data text-xs">{formatBytes(s.memoryBytes)}</td>
                          <td className="py-2 font-data text-xs">
                            {s.cpuPercent !== null ? `${s.cpuPercent.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-2">
                            <Badge variant={ago.stale ? 'warning' : 'success'}>
                              {ago.stale ? `停报 (${ago.text})` : `正常 (${ago.text})`}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card>
              <h2 className="mb-3 text-base font-semibold">系统日志写入队列（LogSink）</h2>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
                  <dt className="text-xs text-[var(--color-muted-foreground)]">当前排队 / 容量</dt>
                  <dd className="mt-1 font-data text-lg font-semibold">
                    {formatNumber(data.logSink?.queueDepth)} / {formatNumber(data.logSink?.capacity)}
                  </dd>
                </div>
                <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
                  <dt className="text-xs text-[var(--color-muted-foreground)]">累计入队 / 写入</dt>
                  <dd className="mt-1 font-data text-lg font-semibold">
                    {formatNumber(data.logSink?.enqueuedTotal)} / {formatNumber(data.logSink?.writtenTotal)}
                  </dd>
                </div>
                <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
                  <dt className="text-xs text-[var(--color-muted-foreground)]">丢弃 / 写失败</dt>
                  <dd className="mt-1 font-data text-lg font-semibold">
                    {formatNumber(data.logSink?.droppedTotal)} / {formatNumber(data.logSink?.writeFailuresTotal)}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 font-data text-xs text-[var(--color-muted-foreground)]">
                最近落盘：{formatDateTime(data.logSink?.lastFlushAt)}
                {data.logSink?.lastError ? ` · 最近错误：${data.logSink.lastError}` : ''}
              </p>
            </Card>
          </div>

          <Card>
            <h2 className="mb-3 text-base font-semibold">后台任务心跳</h2>
            {(data.heartbeats ?? []).length === 0 ? (
              <p className="text-sm text-[var(--color-muted-foreground)]">暂无任务心跳记录。</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                      <th className="pb-2">任务名</th>
                      <th className="pb-2">状态</th>
                      <th className="pb-2">最近完成 / 启动</th>
                      <th className="pb-2">耗时</th>
                      <th className="pb-2">连续失败</th>
                      <th className="pb-2">最近错误</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {data.heartbeats.map((h) => {
                      const statusMeta = HEARTBEAT_STATUS[h.display_status] ?? HEARTBEAT_STATUS.unknown;
                      return (
                        <tr key={h.job_key}>
                          <td className="py-2 font-data text-xs font-medium">{h.job_key}</td>
                          <td className="py-2">
                            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                          </td>
                          <td className="py-2 font-data text-xs">
                            {formatDateTime(h.last_finished_at ?? h.last_started_at)}
                          </td>
                          <td className="py-2 font-data text-xs">
                            {h.last_duration_ms !== null && h.last_duration_ms !== undefined
                              ? `${h.last_duration_ms} ms`
                              : '—'}
                          </td>
                          <td className="py-2">
                            <Badge variant={(h.failure_streak ?? 0) > 0 ? 'danger' : 'success'}>
                              {h.failure_streak ?? 0}
                            </Badge>
                          </td>
                          <td className="py-2 text-xs text-[var(--color-danger)]">
                            {h.last_error ?? '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Tab 5: 备份与维护 */}
      {data && tab === 'backup' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">定时备份策略</h2>
              <Link
                href="/ops"
                className="text-xs font-medium text-[var(--color-primary)] no-underline hover:underline"
              >
                前往运维与备份 →
              </Link>
            </div>
            <dl className="divide-y divide-[var(--color-border)] text-sm">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">数据库快照定时备份</dt>
                <dd>
                  <Badge variant={data.backupConfig.enabled ? 'success' : 'default'}>
                    {data.backupConfig.enabled
                      ? `已启用 · 每 ${data.backupConfig.intervalHours} 小时`
                      : '未启用'}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">快照保留天数</dt>
                <dd className="font-data font-medium">{data.backupConfig.retentionDays} 天</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">完整备份（含上传文件）</dt>
                <dd>
                  <Badge variant={data.backupConfig.fullEnabled ? 'success' : 'default'}>
                    {data.backupConfig.fullEnabled
                      ? `已启用 · 每 ${data.backupConfig.fullIntervalHours} 小时`
                      : '未启用'}
                  </Badge>
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">监控采样与数据留存策略</h2>
              <Link
                href="/settings#observability-settings"
                className="text-xs font-medium text-[var(--color-primary)] no-underline hover:underline"
              >
                前往设置调整 →
              </Link>
            </div>
            <dl className="divide-y divide-[var(--color-border)] text-sm">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">运行监控采样间隔</dt>
                <dd className="font-data font-medium">
                  每 {data.config.sampleIntervalMinutes} 分钟
                </dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">运行监控趋势保留</dt>
                <dd className="font-data font-medium">{data.config.retentionDays} 天</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">审计日志留存</dt>
                <dd className="font-data font-medium">{data.backupConfig.auditRetentionDays} 天</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-[var(--color-muted-foreground)]">下载事件 / 会话留存</dt>
                <dd className="font-data font-medium">
                  {data.backupConfig.downloadEventRetentionDays} 天 /{' '}
                  {data.backupConfig.downloadSessionRetentionDays} 天
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      )}

      <TrendZoomModal series={zoomSeries} onClose={() => setZoomSeries(null)} />
    </div>
  );
}
