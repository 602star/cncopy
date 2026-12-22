'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Skeleton } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';
import type { SqliteReport } from '@/lib/sqlite-monitor';
import { SqlitePanel } from './SqlitePanel';
import { PageHeader } from '../_components/PageHeader';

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
}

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

function formatBytes(n: number): string {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatNumber(n: number): string {
  return n.toLocaleString('zh-CN');
}

/** 秒 → 「2 天 3 小时」/「5 分钟」可读时长。 */
function formatUptime(seconds: number | null): string {
  if (seconds == null) return '—';
  if (seconds < 60) return `${Math.floor(seconds)} 秒`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时 ${mins % 60} 分`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

/** 上报时间 → 「12 秒前」；超过 3 分钟视为可能已停报。 */
function formatAgo(ts: string): { text: string; stale: boolean } {
  const diff = Date.now() - new Date(ts).getTime();
  if (!Number.isFinite(diff)) return { text: '—', stale: true };
  const secs = Math.max(0, Math.floor(diff / 1000));
  const stale = secs > 180;
  if (secs < 60) return { text: `${secs} 秒前`, stale };
  const mins = Math.floor(secs / 60);
  if (mins < 60) return { text: `${mins} 分钟前`, stale };
  return { text: `${Math.floor(mins / 60)} 小时前`, stale };
}

/** CPU 占用着色：与节点表格同一套阈值（60/80）。 */
function cpuClass(pct: number): string {
  if (pct >= 80) return 'text-[var(--color-danger)]';
  if (pct >= 60) return 'text-[var(--color-warning)]';
  return 'text-[var(--color-foreground)]';
}

export default function ObservabilityPage() {
  const [data, setData] = useState<ObsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const load = useCallback(async () => {
    try {
      const d = await apiGet<ObsSnapshot>('/api/observability', { toast: false });
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 自动刷新：每 5 秒拉一次快照（只读内存 registry，开销极小）。
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [autoRefresh, load]);

  const totalQueries = (data?.sqliteQueries ?? []).reduce((a, b) => a + b.total, 0);
  const totalSlow = (data?.sqliteSlowQueries ?? []).reduce((a, b) => a + b.total, 0);
  const totalLocks = (data?.sqliteLocks ?? []).reduce((a, b) => a + b.total, 0);
  const totalHttp = (data?.httpRequests ?? []).reduce((a, b) => a + b.total, 0);

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="可观测性"
        description="SQLite 慢查询 / 大表行数 / DB 文件大小 / HTTP 请求 / 服务进程占用"
        actions={
          <>
            <Button variant="outline" onClick={() => void load()}>
              刷新
            </Button>
            <Button variant={autoRefresh ? 'secondary' : 'ghost'} onClick={() => setAutoRefresh((v) => !v)}>
              {autoRefresh ? '自动刷新：开' : '自动刷新：关'}
            </Button>
          </>
        }
      />

      {loading && !data ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i}>
                <Skeleton variant="text" width="5rem" />
                <Skeleton variant="title" width="3rem" height="2rem" />
              </Card>
            ))}
          </div>
          <Card>
            <Skeleton variant="rect" height="10rem" />
          </Card>
        </div>
      ) : error ? (
        <Card>
          <p className="text-[var(--color-danger)]">加载失败：{error}</p>
        </Card>
      ) : !data ? null : (
        <>
          <SqlitePanel analytics={data.analytics} report={data.sqlite} formatBytes={formatBytes} />
          <h2 className="mb-3 font-semibold">Admin 进程累计统计</h2>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">SQLite 查询总量</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{formatNumber(totalQueries)}</p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                平均 {data.sqliteAvgQueryMs.toFixed(2)} ms
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">慢查询（阈值 {data.slowQueryThresholdMs}ms）</p>
              <p className={`mt-1 text-2xl font-bold ${totalSlow > 0 ? 'text-[var(--color-warning)]' : 'text-[var(--color-success)]'}`}>
                {formatNumber(totalSlow)}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">锁竞争</p>
              <p className={`mt-1 text-2xl font-bold ${totalLocks > 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-success)]'}`}>
                {formatNumber(totalLocks)}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">HTTP 请求</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{formatNumber(totalHttp)}</p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                平均 {data.httpAvgMs.toFixed(2)} ms
              </p>
            </Card>
          </div>

          {/* 服务进程占用（web / admin 自身进程） */}
          <Card className="mb-6">
            <h2 className="mb-1 text-sm font-semibold text-[var(--color-muted-foreground)]">服务进程占用</h2>
            <p className="mb-3 text-xs text-[var(--color-muted-foreground)]">
              各服务自身上报的进程水位，默认每 15 秒写入控制库。CPU 按核心数归一：100% = 占满本机全部核心。
            </p>
            {data.services.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据（等待各服务首次上报）</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--color-border)]">
                    <tr className="text-xs text-[var(--color-muted-foreground)]">
                      <th className="pb-2 pr-4 font-medium">服务</th>
                      <th className="pb-2 pr-4 font-medium">CPU</th>
                      <th className="pb-2 pr-4 font-medium">内存 (RSS)</th>
                      <th className="pb-2 pr-4 font-medium">堆</th>
                      <th className="pb-2 pr-4 font-medium">事件循环延迟</th>
                      <th className="pb-2 pr-4 font-medium">运行时长</th>
                      <th className="pb-2 font-medium">上报</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.services.map((s) => {
                      const ago = formatAgo(s.reportedAt);
                      return (
                        <tr key={s.service} className="border-b border-[var(--color-border)] last:border-0">
                          <td className="py-2 pr-4">
                            <p className="font-medium text-[var(--color-foreground)]">{SERVICE_LABEL[s.service] ?? s.service}</p>
                            <p className="font-data text-xs text-[var(--color-muted-foreground)]">
                              {s.pid != null ? `pid ${s.pid}` : '—'}
                            </p>
                          </td>
                          <td className="py-2 pr-4">
                            {s.cpuPercent != null ? (
                              <span className={`font-data font-medium ${cpuClass(s.cpuPercent)}`}>{s.cpuPercent.toFixed(1)}%</span>
                            ) : (
                              <span className="text-xs text-[var(--color-muted-foreground)]">—</span>
                            )}
                          </td>
                          <td className="py-2 pr-4 font-data text-[var(--color-foreground)]">
                            {s.memoryBytes != null ? formatBytes(s.memoryBytes) : '—'}
                          </td>
                          <td className="py-2 pr-4 font-data text-xs text-[var(--color-muted-foreground)]">
                            {s.heapUsedBytes != null && s.heapTotalBytes != null
                              ? `${formatBytes(s.heapUsedBytes)} / ${formatBytes(s.heapTotalBytes)}`
                              : '—'}
                          </td>
                          <td className="py-2 pr-4 font-data text-[var(--color-foreground)]">
                            {s.eventLoopLagMs != null ? `${s.eventLoopLagMs.toFixed(1)} ms` : '—'}
                          </td>
                          <td className="py-2 pr-4 font-data text-xs text-[var(--color-muted-foreground)]">
                            {formatUptime(s.uptimeSeconds)}
                          </td>
                          <td className="py-2">
                            <Badge variant={ago.stale ? 'warning' : 'success'}>{ago.text}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* 慢查询 / 锁竞争明细 */}
          {(data.sqliteSlowQueries.length > 0 || data.sqliteLocks.length > 0) && (
            <Card className="mb-6">
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">Admin SQLite 异常操作</h2>
              <div className="space-y-3">
                {data.sqliteSlowQueries.map((q) => (
                  <div key={`slow-${q.op}`} className="flex items-center justify-between text-sm">
                    <span className="text-[var(--color-foreground)]">
                      {OP_LABEL[q.op] ?? q.op} <span className="text-xs text-[var(--color-muted-foreground)]">慢查询</span>
                    </span>
                    <Badge variant="warning">{formatNumber(q.total)}</Badge>
                  </div>
                ))}
                {data.sqliteLocks.map((q) => (
                  <div key={`lock-${q.op}`} className="flex items-center justify-between text-sm">
                    <span className="text-[var(--color-foreground)]">
                      {OP_LABEL[q.op] ?? q.op} <span className="text-xs text-[var(--color-muted-foreground)]">锁竞争</span>
                    </span>
                    <Badge variant="danger">{formatNumber(q.total)}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* 大表行数 + DB 文件大小 */}
          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">大表行数</h2>
              {data.tableRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据（等待后台采样）</p>
              ) : (
                <div className="space-y-2">
                  {data.tableRows.map((t) => (
                    <div key={t.table} className="flex items-center justify-between text-sm">
                      <span className="text-[var(--color-foreground)]">{TABLE_LABEL[t.table] ?? t.table}</span>
                      <span className="font-data text-[var(--color-foreground)]">{formatNumber(t.rows)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">DB 文件大小</h2>
              {data.dbSizeBytes.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据（等待后台采样）</p>
              ) : (
                <div className="space-y-2">
                  {data.dbSizeBytes.map((f, i) => (
                    <div key={`${f.service}-${f.file}-${i}`} className="flex items-center justify-between text-sm">
                      <span className="text-[var(--color-foreground)]">
                        {f.service} · {f.file === 'main' ? '主文件' : f.file.toUpperCase()}
                      </span>
                      <span className="font-data text-[var(--color-foreground)]">{formatBytes(f.bytes)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* HTTP 请求明细 */}
          <Card className="mb-6">
            <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">
              HTTP 请求明细（Top {data.httpRequests.length}）
            </h2>
            {data.httpRequests.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无请求记录</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--color-border)]">
                    <tr className="text-xs text-[var(--color-muted-foreground)]">
                      <th className="pb-2 pr-4 font-medium">方法</th>
                      <th className="pb-2 pr-4 font-medium">路由</th>
                      <th className="pb-2 pr-4 font-medium">状态</th>
                      <th className="pb-2 font-medium">次数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.httpRequests.map((r, i) => (
                      <tr key={`${r.method}-${r.route}-${r.status}-${i}`} className="border-b border-[var(--color-border)] last:border-0">
                        <td className="py-2 pr-4">
                          <span className="font-data text-xs font-medium text-[var(--color-primary)]">{r.method}</span>
                        </td>
                        <td className="py-2 pr-4 font-mono text-xs text-[var(--color-foreground)]">{r.route}</td>
                        <td className="py-2 pr-4">
                          <Badge variant={r.status.startsWith('5') ? 'danger' : r.status.startsWith('4') ? 'warning' : 'success'}>
                            {r.status}
                          </Badge>
                        </td>
                        <td className="py-2 font-data text-[var(--color-foreground)]">{formatNumber(r.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
