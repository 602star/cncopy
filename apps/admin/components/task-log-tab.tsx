'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, Skeleton } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';

interface HeartbeatItem {
  job_key: string;
  display_status: 'timeout' | 'failed' | 'stale' | 'running' | 'healthy' | 'unknown';
  stale: boolean;
  last_started_at: string | null;
  last_finished_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  failure_streak: number;
  expected_interval_sec: number;
  last_duration_ms: number | null;
  last_error: string | null;
}

interface TaskRunItem {
  id: number;
  project_key: string | null;
  trigger: string;
  status: string;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  duration_ms: number | null;
}

interface TaskLogsResponse {
  sampledAt: string;
  heartbeats: HeartbeatItem[];
  runs: TaskRunItem[];
}

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function heartbeatTone(status: HeartbeatItem['display_status']): 'success' | 'danger' | 'warning' | 'info' | 'default' {
  switch (status) {
    case 'healthy':
      return 'success';
    case 'failed':
    case 'timeout':
      return 'danger';
    case 'stale':
      return 'warning';
    case 'running':
      return 'info';
    default:
      return 'default';
  }
}

export function TaskLogTab() {
  const [data, setData] = useState<TaskLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<TaskLogsResponse>('/api/logs/tasks?limit=50');
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return <Skeleton className="h-64 w-full" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="font-data text-xs text-[var(--color-muted-foreground)]">
          采集时间：{data ? formatTime(data.sampledAt) : '—'}（状态优先级：timeout &gt; failed &gt; stale &gt; running &gt; healthy）
        </p>
        <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
          刷新
        </Button>
      </div>

      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-[var(--color-foreground)]">后台任务心跳</h2>
        {!data || data.heartbeats.length === 0 ? (
          <EmptyState title="暂无心跳记录" description="等待内嵌维护任务首轮执行后自动写入。" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-muted-foreground)]">
                <tr>
                  <th className="py-2 pr-4">任务</th>
                  <th className="py-2 pr-4">状态</th>
                  <th className="py-2 pr-4">最近成功</th>
                  <th className="py-2 pr-4">最近失败</th>
                  <th className="py-2 pr-4">耗时</th>
                  <th className="py-2">错误信息</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {data.heartbeats.map((hb) => (
                  <tr key={hb.job_key}>
                    <td className="py-2.5 pr-4 font-data font-medium">{hb.job_key}</td>
                    <td className="py-2.5 pr-4">
                      <Badge variant={heartbeatTone(hb.display_status)}>
                        {hb.display_status}
                        {hb.stale && hb.display_status !== 'stale' ? ' (stale)' : ''}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-4 font-data text-xs">{formatTime(hb.last_success_at)}</td>
                    <td className="py-2.5 pr-4 font-data text-xs">
                      {formatTime(hb.last_failure_at)}
                      {hb.failure_streak > 0 ? ` (连败 ${hb.failure_streak})` : ''}
                    </td>
                    <td className="py-2.5 pr-4 font-data text-xs">
                      {hb.last_duration_ms !== null ? `${hb.last_duration_ms} ms` : '—'}
                    </td>
                    <td className="py-2.5 font-data text-xs text-[var(--color-danger)]">
                      {hb.last_error || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-[var(--color-foreground)]">最近同步任务执行流水</h2>
        {!data || data.runs.length === 0 ? (
          <EmptyState title="暂无同步任务记录" description="触发项目同步后将在此记录执行历史。" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-muted-foreground)]">
                <tr>
                  <th className="py-2 pr-4">ID</th>
                  <th className="py-2 pr-4">项目</th>
                  <th className="py-2 pr-4">触发方式</th>
                  <th className="py-2 pr-4">状态</th>
                  <th className="py-2 pr-4">耗时</th>
                  <th className="py-2 pr-4">创建时间</th>
                  <th className="py-2">错误</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {data.runs.map((run) => (
                  <tr key={run.id}>
                    <td className="py-2 pr-4 font-data text-xs">#{run.id}</td>
                    <td className="py-2 pr-4 font-data text-xs">{run.project_key ?? '—'}</td>
                    <td className="py-2 pr-4 text-xs">{run.trigger}</td>
                    <td className="py-2 pr-4">
                      <Badge
                        variant={
                          run.status === 'done' || run.status === 'success'
                            ? 'success'
                            : run.status === 'error' || run.status === 'failed'
                              ? 'danger'
                              : 'info'
                        }
                      >
                        {run.status}
                      </Badge>
                    </td>
                    <td className="py-2 pr-4 font-data text-xs">
                      {run.duration_ms !== null ? `${run.duration_ms} ms` : '—'}
                    </td>
                    <td className="py-2 pr-4 font-data text-xs">{formatTime(run.created_at)}</td>
                    <td className="py-2 font-data text-xs text-[var(--color-danger)]">
                      {run.error || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
