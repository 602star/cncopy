'use client';

import { useEffect,useState } from 'react';
import { Badge, Button, Card, Table, Pagination, ConfirmDialog, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
import { ProjectLabels, useProjectTable } from '../_components/ProjectClassification';
import type { ProjectSummary } from '@/lib/project-classification';
import { pollJobUntilDone } from '@/lib/sync-poll';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import { ErrorState } from '../_components/ErrorState';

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

function syncBadge(p: Project) {
  if (!p.github_owner || !p.github_repo) return <span className="text-xs text-[var(--color-muted-foreground)]">未配置仓库</span>;
  if (p.sync_status === 'error') return <Badge variant="danger">异常</Badge>;
  if (p.sync_status === 'ok') return <Badge variant="success">正常</Badge>;
  return <Badge variant="default">未同步</Badge>;
}

export default function SyncPage() {
  const { data, loading, error: loadError, reload } = useApi<{ projects: Project[] }>(
    () => apiGet('/api/projects', { toast: false }),
    [],
  );
  const projects = data?.projects ?? [];

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const table = useProjectTable<Project>({
    data: projects,
    pageSize: 15,
    searchText: (p) => `${p.github_owner ?? ''} ${p.github_repo ?? ''}`,
    sortValue: (p, key) => {
      if (key === 'name') return p.name;
      if (key === 'last_sync_at') return p.last_sync_at ? new Date(p.last_sync_at).getTime() : 0;
      if (key === 'failures') return p.consecutive_failures;
      return null;
    },
    initialSort: { key: 'name', dir: 'asc' },
  }, (p) => p, () => setSelected(new Set()));

  const configured = table.filtered.filter((p)=>p.github_owner && p.github_repo);
  const pageProjects = table.rows.filter((p) => p.github_owner && p.github_repo);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<Project | null>(null);
  const [bulkSyncing, setBulkSyncing] = useState(false);

  const {data:recent,reload:reloadBatches}=useApi<{batches:{id:number;at:string;pending:number;running:number;ok:number;unchanged:number;error:number;skipped:number;expired:number}[]}>(()=>apiGet('/api/sync/jobs?batches=recent',{toast:false}),[]);
  const inProgress=recent?.batches.some(b=>b.pending+b.running>0);
  useEffect(()=>{
    if(!inProgress)return;
    const timer=setInterval(()=>void reloadBatches(),5000);
    return ()=>clearInterval(timer);
  },[inProgress,reloadBatches]);
  useEffect(()=>{if(inProgress===false)void reload()},[inProgress,reload]);

  function toggleSelect(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectPage() {
    setSelected((prev) => {
      const pageIds = pageProjects.map((p) => p.id);
      const allSelected = pageIds.length > 0 && pageIds.every((id) => prev.has(id));
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function bulkSync() {
    if (selected.size === 0) return;
    setBulkSyncing(true);
    setSyncResult(null);
    try {
      const res = await apiPost<{ job_ids: number[]; skipped_unconfigured?: number }>(
        '/api/sync/batch',
        { project_ids: Array.from(selected) },
      );
      const jobIds = res.job_ids ?? [];
      if (jobIds.length === 0) {
        setSyncResult('没有可同步的项目（未配置 GitHub 仓库）');
        showToast('无可同步项目', 'error');
        setSelected(new Set());
        return;
      }
      showToast(`已提交 ${jobIds.length} 个同步任务`, 'success');
      void reloadBatches();
      setSelected(new Set());
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setBulkSyncing(false);
    }
  }

  async function triggerSync(p: Project) {
    setSyncingId(p.id);
    setSyncResult(null);
    try {
      const res = await apiPost<{ job_id: number }>(`/api/sync/${p.id}`, undefined);
      setSyncResult('同步中…');
      const job = await pollJobUntilDone(res.job_id);
      if (job.status === 'ok') {
        const releases = (job.result as { releases?: number } | null)?.releases;
        setSyncResult(`同步完成，处理 ${releases ?? '—'} 个 Release`);
        showToast('同步完成', 'success');
      } else if (job.status === 'not_modified') {
        setSyncResult('无更新（304 not modified）');
        showToast('无更新', 'success');
      } else if(job.status !== 'error'){
        setSyncResult('任务仍在排队或执行，请稍后查看');
      } else {
        setSyncResult(`同步失败：${job.error ?? '未知错误'}`);
        showToast('同步失败', 'error');
      }
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setSyncingId(null);
    }
  }

  const columns: Column<Project>[] = [
    {
      key: 'select',
      header: '',
      render: (p) =>
        p.github_owner && p.github_repo ? (
          <input
            type="checkbox"
            checked={selected.has(p.id)}
            onChange={() => toggleSelect(p.id)}
            aria-label={`选择项目 ${p.name}`}
          />
        ) : null,
    },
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
      header: 'GitHub 仓库',
      render: (p) =>
        p.github_owner && p.github_repo ? (
          <code className="text-xs text-[var(--color-muted-foreground)]">{p.github_owner}/{p.github_repo}</code>
        ) : (
          <span className="text-xs text-[var(--color-muted-foreground)]">未配置</span>
        ),
    },
    { key: 'status', header: '同步状态', render: (p) => syncBadge(p) },
    { key: 'last_sync_at', header: '上次同步', sortable: true, render: (p) => <span className="text-xs text-[var(--color-muted-foreground)]">{formatTime(p.last_sync_at)}</span> },
    { key: 'failures', header: '连续失败', sortable: true, render: (p) => <span className={p.consecutive_failures > 0 ? 'text-[var(--color-danger)]' : 'text-[var(--color-muted-foreground)]'}>{p.consecutive_failures}</span> },
    { key: 'last_error', header: '最近错误', render: (p) => <span className="max-w-[240px] truncate text-xs text-[var(--color-muted-foreground)]" title={p.last_error ?? ''}>{p.last_error ?? '—'}</span> },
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
        title="GitHub 同步"
        description="查看各项目的 GitHub Release 元数据同步状态，手动触发同步"
        actions={<SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索项目、仓库或标签" />}
      />

      {!!recent?.batches.length&&<Card className="mb-4">
        <h2 className="mb-2 text-sm font-medium">最近批量同步</h2>
        {recent.batches.map(b=><p key={b.id} className="py-1 text-sm">
          {formatTime(b.at)} · 排队 {b.pending} · 执行中 {b.running} · 成功 {b.ok} · 无变化 {b.unchanged} · 失败 {b.error} · 跳过 {b.skipped}{b.expired>0?` · 已清理 ${b.expired}`:''}
        </p>)}
      </Card>}
      {syncResult && (
        <Card className="mb-4">
          <p className="text-sm text-[var(--color-foreground)]">{syncResult}</p>
        </Card>
      )}

      {table.filters}
      {loading ? (
        <Card><Table columns={columns} data={[]} loading /></Card>
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : projects.length === 0 ? (
        <Card><p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无项目</p></Card>
      ) : (
        <Card>
          {pageProjects.length > 0 && !selected.size && (
            <Button size="sm" className="mb-3" variant="secondary" onClick={toggleSelectPage}>全选本页</Button>
          )}
          {selected.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-[var(--color-info-soft)] bg-[var(--color-info-soft)] px-3 py-2">
              <span className="text-sm font-medium text-[var(--color-info-soft-foreground)]">已选 {selected.size} 个项目</span>
              {pageProjects.length > 0 && <Button size="sm" variant="secondary" onClick={toggleSelectPage}>
                {pageProjects.some((p) => !selected.has(p.id)) ? '全选本页' : '取消全选本页'}
              </Button>}
              {configured.length>pageProjects.length&&configured.length<=500&&<Button size="sm" variant="secondary" onClick={()=>setSelected(new Set(configured.map(p=>p.id)))}>全选筛选结果（{configured.length}）</Button>}
              {selected.size > 500 && <span className="text-sm text-[var(--color-danger)]">单次最多同步 500 个项目</span>}
              <Button size="sm" disabled={selected.size > 500} onClick={() => void bulkSync()} loading={bulkSyncing}>批量同步</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>清除</Button>
            </div>
          )}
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
