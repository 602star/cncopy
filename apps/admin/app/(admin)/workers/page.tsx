'use client';

import { useState } from 'react';
import { Badge, Button, Card, Table, ConfirmDialog, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
import { RefreshIcon, CheckCircleIcon } from '../_components/icons';
import { useDataTable } from '@/lib/use-data-table';
import { pollJobUntilDone } from '@/lib/sync-poll';

interface Project {
  id: number;
  key: string;
  name: string;
  github_owner: string | null;
  github_repo: string | null;
  status: string;
  sync_status: string | null;
  last_sync_at: string | null;
  next_sync_at: string | null;
  consecutive_failures: number;
  last_error: string | null;
}

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN');
}

/** 是否到期(未同步过或 next_sync_at <= now)。 */
function isDue(p: Project): boolean {
  return !p.next_sync_at || new Date(p.next_sync_at).getTime() <= Date.now();
}

export default function WorkersPage() {
  const { data, loading, reload } = useApi<{ projects: Project[] }>(
    () => apiGet('/api/projects', { toast: false }),
    [],
  );
  const settingsApi = useApi<{ settings: Record<string, string> }>(
    () => apiGet('/api/settings', { toast: false }),
    [],
  );
  const syncIntervalHours = settingsApi.data?.settings['sync.interval_hours'] ?? '24';
  const projects = data?.projects ?? [];

  const activeProjects = projects.filter((p) => p.status === 'ACTIVE');
  const dueProjects = activeProjects.filter(isDue);
  const erroredProjects = activeProjects.filter(
    (p) => p.sync_status === 'error' || p.consecutive_failures > 0,
  );

  // 下次调度时间 = 到期项目中最早的 next_sync_at(若有);否则为「立即」。
  const nextRunTs = dueProjects
    .map((p) => (p.next_sync_at ? new Date(p.next_sync_at).getTime() : Date.now()))
    .reduce((min, t) => Math.min(min, t), Date.now());
  const hasFutureDue = dueProjects.some((p) => p.next_sync_at && new Date(p.next_sync_at).getTime() > Date.now());

  // 最近一次运行 = 所有项目最近同步时间的最大值。
  const lastRunTs = projects
    .map((p) => (p.last_sync_at ? new Date(p.last_sync_at).getTime() : 0))
    .reduce((max, t) => Math.max(max, t), 0);

  const table = useDataTable<Project>({
    data: dueProjects,
    pageSize: 15,
    searchText: (p) => `${p.name} ${p.key} ${p.github_owner ?? ''} ${p.github_repo ?? ''}`,
    sortValue: (p, key) => {
      if (key === 'name') return p.name;
      if (key === 'next_sync_at') return p.next_sync_at ? new Date(p.next_sync_at).getTime() : 0;
      if (key === 'last_sync_at') return p.last_sync_at ? new Date(p.last_sync_at).getTime() : 0;
      return null;
    },
    initialSort: { key: 'next_sync_at', dir: 'asc' },
  });

  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<Project | null>(null);

  async function triggerSync(p: Project) {
    setSyncingId(p.id);
    try {
      const res = await apiPost<{ job_id: number }>(`/api/sync/${p.id}`, undefined);
      const job = await pollJobUntilDone(res.job_id);
      if (job.status === 'ok') {
        const releases = (job.result as { releases?: number } | null)?.releases;
        showToast(`同步完成，处理 ${releases ?? '—'} 个 Release`, 'success');
      } else if (job.status === 'not_modified') showToast('无更新（304 not modified）', 'success');
      else showToast(`同步失败：${job.error ?? '未知错误'}`, 'error');
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setSyncingId(null);
    }
  }

  const columns: Column<Project>[] = [
    {
      key: 'name',
      header: '项目',
      sortable: true,
      render: (p) => (
        <div>
          <p className="font-medium text-gray-900">{p.name}</p>
          <p className="text-xs text-gray-400">{p.key}</p>
        </div>
      ),
    },
    {
      key: 'github',
      header: '仓库',
      render: (p) =>
        p.github_owner && p.github_repo ? (
          <code className="text-xs text-gray-700">{p.github_owner}/{p.github_repo}</code>
        ) : (
          <span className="text-xs text-gray-400">未配置</span>
        ),
    },
    {
      key: 'next_sync_at',
      header: '下次调度',
      sortable: true,
      render: (p) =>
        p.next_sync_at ? (
          <span className="text-xs text-gray-600">{formatTime(p.next_sync_at)}</span>
        ) : (
          <Badge variant="info">待首次同步</Badge>
        ),
    },
    { key: 'last_sync_at', header: '上次运行', sortable: true, render: (p) => <span className="text-xs text-gray-500">{formatTime(p.last_sync_at)}</span> },
    {
      key: 'actions',
      header: '操作',
      render: (p) =>
        p.github_owner && p.github_repo ? (
          <Button size="sm" variant="secondary" loading={syncingId === p.id} onClick={() => setConfirmTarget(p)}>
            立即同步
          </Button>
        ) : (
          <span className="text-xs text-gray-400">—</span>
        ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">后台任务</h1>
        <p className="mt-1 text-sm text-gray-500">查看 GitHub Release 元数据同步 worker 的调度与健康状态</p>
      </div>

      {/* Worker 概览 */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-sm font-medium text-gray-500">Worker</p>
          <p className="mt-1 flex items-center gap-2 text-lg font-semibold text-gray-900">
            <RefreshIcon className="h-5 w-5 text-[var(--color-primary)]" /> github-sync
          </p>
          <p className="mt-0.5 text-xs text-gray-400">自动同步间隔 {syncIntervalHours} 小时</p>
        </Card>
        <Card>
          <p className="text-sm font-medium text-gray-500">调度状态</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">
            <Badge variant={erroredProjects.length === 0 ? 'success' : 'danger'}>
              {erroredProjects.length === 0 ? '正常' : '有异常'}
            </Badge>
          </p>
          <p className="mt-0.5 text-xs text-gray-400">{erroredProjects.length} 个项目同步异常</p>
        </Card>
        <Card>
          <p className="text-sm font-medium text-gray-500">下次运行</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">
            {hasFutureDue ? formatTime(new Date(nextRunTs).toISOString()) : '立即'}
          </p>
          <p className="mt-0.5 text-xs text-gray-400">{dueProjects.length} 个项目待调度</p>
        </Card>
        <Card>
          <p className="text-sm font-medium text-gray-500">最近运行</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">{lastRunTs ? formatTime(new Date(lastRunTs).toISOString()) : '—'}</p>
          <p className="mt-0.5 text-xs text-gray-400">{activeProjects.length} 个活跃项目</p>
        </Card>
      </div>

      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-gray-900">待调度队列</h2>
        <input
          value={table.query}
          onChange={(e) => table.setQuery(e.target.value)}
          placeholder="搜索项目 / 仓库"
          className="w-56 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {loading ? (
        <p className="py-8 text-center text-gray-500">加载中…</p>
      ) : dueProjects.length === 0 ? (
        <Card><p className="flex items-center justify-center gap-2 py-8 text-center text-gray-500"><CheckCircleIcon className="h-4 w-4 text-[var(--color-success)]" /> 当前无待调度项目，所有活跃项目均已同步</p></Card>
      ) : (
        <Card>
          <Table columns={columns} data={table.rows} rowKey={(p) => String(p.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
        </Card>
      )}

      <ConfirmDialog
        open={!!confirmTarget}
        title="立即同步"
        message={confirmTarget ? `确定立即同步项目「${confirmTarget.name}」的 GitHub Release 元数据吗？` : ''}
        confirmText="同步"
        danger={false}
        onConfirm={() => {
          if (confirmTarget) {
            const p = confirmTarget;
            setConfirmTarget(null);
            void triggerSync(p);
          }
        }}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
