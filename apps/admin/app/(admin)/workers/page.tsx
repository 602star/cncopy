'use client';

import { useState } from 'react';
import { Badge, Button, Card, Table, Pagination, ConfirmDialog, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
import { RefreshIcon, CheckCircleIcon } from '../_components/icons';
import { ProjectLabels, useProjectTable } from '../_components/ProjectClassification';
import type { ProjectSummary } from '@/lib/project-classification';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import { ErrorState } from '../_components/ErrorState';
import { pollJobUntilDone } from '@/lib/sync-poll';

interface Project extends ProjectSummary {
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
  const { data, loading, error: loadError, reload } = useApi<{ projects: Project[] }>(
    () => apiGet('/api/projects', { toast: false }),
    [],
  );
  const settingsApi = useApi<{ settings: Record<string, string> }>(
    () => apiGet('/api/settings', { toast: false }),
    [],
  );
  const syncIntervalHours = settingsApi.data?.settings['sync.interval_hours'] ?? '24';
  const projects = data?.projects ?? [];

  const activeProjects = projects.filter((p) => p.status === 'ACTIVE' && p.github_owner && p.github_repo);
  const dueProjects = activeProjects.filter(isDue);
  const erroredProjects = activeProjects.filter(
    (p) => p.sync_status === 'error' || p.consecutive_failures > 0,
  );

  const tasks = useApi<{heartbeats:{job_key:string;display_status:string;last_started_at:string|null;last_success_at:string|null}[]}>(()=>apiGet('/api/logs/tasks?limit=1'),[])
  const beat=tasks.data?.heartbeats.find(h=>h.job_key==='github-sync')
  const healthy=beat && ['healthy','running'].includes(beat.display_status)
  const oldestDue = Math.min(...dueProjects.map(p=>p.next_sync_at?Date.parse(p.next_sync_at):Infinity));
  const nextRunTs=Math.min(...activeProjects.map(p=>p.next_sync_at?Date.parse(p.next_sync_at):0))

  const table = useProjectTable<Project>({
    data: dueProjects,
    pageSize: 15,
    searchText: (p) => `${p.github_owner ?? ''} ${p.github_repo ?? ''}`,
    sortValue: (p, key) => {
      if (key === 'name') return p.name;
      if (key === 'next_sync_at') return p.next_sync_at ? new Date(p.next_sync_at).getTime() : 0;
      if (key === 'last_sync_at') return p.last_sync_at ? new Date(p.last_sync_at).getTime() : 0;
      return null;
    },
    initialSort: { key: 'next_sync_at', dir: 'asc' },
  }, (p) => p);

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
      else if(job.status!=='error') showToast('任务仍在排队或执行，请稍后查看','info');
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
          <p className="font-medium text-[var(--color-foreground)]">{p.name}</p>
          <p className="text-xs text-[var(--color-muted-foreground)]">{p.key}</p>
          <ProjectLabels project={p} />
        </div>
      ),
    },
    {
      key: 'github',
      header: '仓库',
      render: (p) =>
        p.github_owner && p.github_repo ? (
          <code className="text-xs text-[var(--color-muted-foreground)]">{p.github_owner}/{p.github_repo}</code>
        ) : (
          <span className="text-xs text-[var(--color-muted-foreground)]">未配置</span>
        ),
    },
    {
      key: 'next_sync_at',
      header: '下次调度',
      sortable: true,
      render: (p) =>
        p.next_sync_at ? (
          <span className="text-xs text-[var(--color-muted-foreground)]">{formatTime(p.next_sync_at)}</span>
        ) : (
          <Badge variant="info">待首次同步</Badge>
        ),
    },
    { key: 'last_sync_at', header: '上次运行', sortable: true, render: (p) => <span className="text-xs text-[var(--color-muted-foreground)]">{formatTime(p.last_sync_at)}</span> },
    {
      key: 'actions',
      header: '操作',
      render: (p) =>
        p.github_owner && p.github_repo ? (
          <Button size="sm" variant="secondary" loading={syncingId === p.id} onClick={() => setConfirmTarget(p)}>
            立即同步
          </Button>
        ) : (
          <span className="text-xs text-[var(--color-muted-foreground)]">—</span>
        ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="后台任务"
        description="查看 GitHub Release 元数据同步 worker 的调度与健康状态"
      />

      {/* Worker 概览 */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-sm font-medium text-[var(--color-muted-foreground)]">Worker</p>
          <p className="mt-1 flex items-center gap-2 text-lg font-semibold text-[var(--color-foreground)]">
            <RefreshIcon className="h-5 w-5 text-[var(--color-primary)]" /> github-sync
          </p>
          <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">自动同步间隔 {syncIntervalHours} 小时</p>
        </Card>
        <Card>
          <p className="text-sm font-medium text-[var(--color-muted-foreground)]">调度状态</p>
          <p className="mt-1 text-lg font-semibold text-[var(--color-foreground)]">
            <Badge variant={healthy ? 'success' : 'danger'}>
              {healthy ? beat?.display_status==='running'?'扫描中':'正常' : beat?'异常或已超时':'未收到心跳'}
            </Badge>
          </p>
          <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">{erroredProjects.length} 个项目同步异常</p>
        </Card>
        <Card>
          <p className="text-sm font-medium text-[var(--color-muted-foreground)]">项目下次到期</p>
          <p className="mt-1 text-lg font-semibold text-[var(--color-foreground)]">
            {!activeProjects.length?'—':dueProjects.length?'已到期':formatTime(new Date(nextRunTs).toISOString())}
          </p>
          <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">{dueProjects.length} 个项目待调度{Number.isFinite(oldestDue)?` · 最长逾期 ${Math.floor((Date.now()-oldestDue)/60000)} 分钟`:""}</p>
        </Card>
        <Card>
          <p className="text-sm font-medium text-[var(--color-muted-foreground)]">最近自动扫描</p>
          <p className="mt-1 text-lg font-semibold text-[var(--color-foreground)]">{formatTime(beat?.last_started_at??null)}</p>
          <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">上次扫描成功 {formatTime(beat?.last_success_at??null)}</p>
        </Card>
      </div>

      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[var(--color-foreground)]">待调度队列</h2>
        <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索项目、仓库或标签" />
      </div>

      {table.filters}
      {loading ? (
        <Card><Table columns={columns} data={[]} loading /></Card>
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : dueProjects.length === 0 ? (
        <Card><p className="flex items-center justify-center gap-2 py-8 text-center text-[var(--color-muted-foreground)]"><CheckCircleIcon className="h-4 w-4 text-[var(--color-success)]" /> 当前无待调度项目，所有活跃项目均已同步</p></Card>
      ) : (
        <Card>
          <Table columns={columns} data={table.rows} rowKey={(p) => String(p.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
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
