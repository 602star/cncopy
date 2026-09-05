'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Skeleton } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';

interface ObsSnapshot {
  slowQueryThresholdMs: number;
  sqliteQueries: { op: string; total: number }[];
  sqliteSlowQueries: { op: string; total: number }[];
  sqliteLocks: { op: string; total: number }[];
  sqliteAvgQueryMs: number;
  tableRows: { table: string; rows: number }[];
  dbSizeBytes: { service: string; file: string; bytes: number }[];
  httpRequests: { service: string; method: string; route: string; status: string; total: number }[];
  httpAvgMs: number;
  gauges: { name: string; value: number }[];
}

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

const GAUGE_LABEL: Record<string, string> = {
  rate_limit_keys: '限流键数',
  site_cache_entries: '站点缓存条目',
  event_buffer_depth: '事件缓冲深度',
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
        description="SQLite 慢查询 / 大表行数 / DB 文件大小 / HTTP 请求实时水位"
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
          {/* 概览卡片 */}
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

          {/* 慢查询 / 锁竞争明细 */}
          {(data.sqliteSlowQueries.length > 0 || data.sqliteLocks.length > 0) && (
            <Card className="mb-6">
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">SQLite 异常操作</h2>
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

          {/* 内存水位 */}
          <Card>
            <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">内存水位</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              {data.gauges.map((g) => (
                <div key={g.name} className="rounded-md border border-[var(--color-border)] p-3">
                  <p className="text-xs text-[var(--color-muted-foreground)]">{GAUGE_LABEL[g.name] ?? g.name}</p>
                  <p className="mt-1 text-xl font-bold text-[var(--color-foreground)]">{formatNumber(g.value)}</p>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
