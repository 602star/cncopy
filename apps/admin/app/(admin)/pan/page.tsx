'use client';

import { useState } from 'react';
import { Badge, Button, ConfirmDialog, Input, Table, Tabs, Modal, Pagination, showToast, type Column } from '@cncopy/ui';
import { PAN_PROVIDER_LABELS, PAN_PROVIDER_VALUES, PanProvider } from '@cncopy/shared/enums';
import { apiDelete, apiGet, apiPatch, apiPost, useApi } from '@/lib/api-client';
import { useDataTable } from '@/lib/use-data-table';
import { SearchInput } from '../_components/SearchInput';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';

interface Distribution {
  id: number;
  project_id: number | null;
  type: string;
  provider: string;
  url: string | null;
  access_code: string | null;
  status: string;
  sort_order: number;
  pan_health: 'healthy' | 'dead' | 'unknown' | null;
  verified_at: string | null;
  project_name: string | null;
}

interface ProjectOption {
  id: number;
  name: string;
}

const statusLabel: Record<string, string> = {
  PENDING: '待上传',
  READY: '就绪',
  AUTH_REQUIRED: '需授权',
  INVALID: '已失效',
  DISABLED: '已禁用',
};

/** 管理员可选择的网盘供应商(排除占位值 NONE)。 */
const PROVIDER_OPTIONS = PAN_PROVIDER_VALUES.filter((p) => p !== PanProvider.NONE);

type TabKey = 'all' | 'pending' | 'ready';

interface EditForm {
  sort_order: number;
  status: string;
  id: number;
  url: string;
  access_code: string;
  provider: string;
}

interface CreateForm {
  sort_order: number;
  project_id: number;
  provider: string;
  url: string;
  access_code: string;
}

export default function PanPage() {
  const { data, loading, error: loadError, reload } = useApi<{ distributions: Distribution[]; projects: ProjectOption[] }>(
    () => apiGet('/api/pan-distributions', { toast: false }),
    [],
  );
  // 后端已只返回 PAN 类型，这里做兜底过滤。
  const dists = (data?.distributions ?? []).filter((d) => d.type === 'PAN');
  const [tab, setTab] = useState<TabKey>('all');
  const [editing, setEditing] = useState<EditForm | null>(null);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>({
    sort_order: 0,
    project_id: 0,
    provider: 'QUARK',
    url: '',
    access_code: '',
  });
  const [projectFilter, setProjectFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Distribution | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [checking, setChecking] = useState(false);
  const ready = (d: Distribution) => d.status === 'READY' && d.pan_health !== 'dead';

  async function runLinkCheck() {
    setChecking(true);
    try {
      const ids = table.rows.filter(d => d.url && ['READY','AUTH_REQUIRED','INVALID'].includes(d.status)).map(d => d.id);
      if (!ids.length) {
        showToast('本页暂无可检测的链接', 'info');
        return;
      }
      const res = await apiPost<{ checked: number; invalidCount: number; unknownCount: number }>(
        '/api/pan-distributions/check', { ids },
      );
      await reload();
      showToast(`本页已检测 ${res.checked} 条，失效 ${res.invalidCount} 条，待确认 ${res.unknownCount} 条`,
        res.invalidCount ? 'error' : 'success');
    } catch {
      // api-client 已提示错误。
    } finally {
      setChecking(false);
    }
  }

  const tabDists = (() => {
    switch (tab) {
      case 'pending':
        return dists.filter((d) => d.status === 'PENDING');
      case 'ready':
        return dists.filter(ready);
      default:
        return dists;
    }
  })();

  const table = useDataTable<Distribution>({
    data: tabDists,
    pageSize: 15,
    searchText: (d) => `${d.project_name ?? ''} ${PAN_PROVIDER_LABELS[d.provider as PanProvider] ?? d.provider ?? ''}`,
    sortValue: (d, key) => {
      if (key === 'id') return d.id;
      if (key === 'project') return d.project_name ?? '';
      if (key === 'provider') return d.provider ?? '';
      if (key === 'sort_order') return d.sort_order;
      if (key === 'status') return d.status;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  });

  const pendingCount = dists.filter((d) => d.status === 'PENDING').length;

  // 「新增网盘」选择器：按项目名过滤。
  const projectOptions = (data?.projects ?? []).filter((p) => {
    if (!projectFilter.trim()) return true;
    return p.name.toLowerCase().includes(projectFilter.trim().toLowerCase());
  });

  function startEdit(d: Distribution) {
    setEditing({
      id: d.id,
      sort_order: d.sort_order,
      status: d.status,
      url: d.url ?? '',
      access_code: d.access_code ?? '',
      provider: d.provider === PanProvider.NONE ? 'QUARK' : (d.provider ?? 'QUARK'),
    });
  }

  function openCreate() {
    setCreateForm({ sort_order: 0, project_id: 0, provider: 'QUARK', url: '', access_code: '' });
    setProjectFilter('');
    setCreating(true);
  }

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    try {
      await apiPatch(`/api/pan-distributions/${editing.id}`, {
        sort_order: editing.sort_order,
        url: editing.url.trim() || null,
        access_code: editing.access_code.trim() || null,
        provider: editing.provider,
        status: editing.status === 'DISABLED' ? 'DISABLED' : !editing.url.trim() ? 'PENDING' : editing.status,
      });
      setEditing(null);
      showToast('保存成功', 'success');
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  async function saveCreate() {
    if (!createForm.project_id) {
      showToast('请选择项目', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/pan-distributions', {
        sort_order: createForm.sort_order,
        project_id: createForm.project_id,
        provider: createForm.provider,
        url: createForm.url || undefined,
        access_code: createForm.access_code || undefined,
      });
      setCreating(false);
      showToast('添加成功', 'success');
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  async function removeDist() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/pan-distributions/${deleteTarget.id}`);
      showToast('已删除', 'success');
      setDeleteTarget(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setDeleting(false);
    }
  }

  const tabs: { key: string; label: string }[] = [
    { key: 'all', label: `全部 (${dists.length})` },
    { key: 'pending', label: `待上传 (${pendingCount})` },
    { key: 'ready', label: `已就绪 (${dists.filter(ready).length})` },
  ];

  const providerOptions = () =>
    PROVIDER_OPTIONS.map((p) => (
      <option key={p} value={p}>
        {PAN_PROVIDER_LABELS[p]}
      </option>
    ));

  const panColumns: Column<Distribution>[] = [
    { key: 'id', header: 'ID', sortable: true, render: (d) => <span className="text-[var(--color-muted-foreground)]">#{d.id}</span> },
    { key: 'project', header: '项目', sortable: true, render: (d) => <span className="text-[var(--color-muted-foreground)]">{d.project_name ?? `#${d.project_id ?? '—'}`}</span> },
    { key: 'provider', header: '网盘', sortable: true, render: (d) => <span className="text-[var(--color-muted-foreground)]">{PAN_PROVIDER_LABELS[d.provider as PanProvider] ?? d.provider ?? '—'}</span> },
    { key: 'url', header: '链接', render: (d) => d.url ? <a href={d.url} target="_blank" rel="noopener noreferrer" className="max-w-[200px] truncate text-[var(--color-primary)] hover:underline">{d.url.length > 40 ? d.url.slice(0, 40) + '...' : d.url}</a> : <span className="text-[var(--color-muted-foreground)]">—</span> },
    { key: 'access_code', header: '提取码', render: (d) => d.access_code ? <code className="rounded bg-[var(--color-background)] px-1.5 py-0.5 text-xs text-[var(--color-muted-foreground)]">{d.access_code}</code> : <span className="text-[var(--color-muted-foreground)]">—</span> },
    { key: 'sort_order', header: '优先级', sortable: true, render: d => <span>{d.sort_order}</span> },
    {
      key: 'status', header: '状态', sortable: true,
      render: (d) => {
        const dead = d.pan_health === 'dead';
        const status = dead && ['READY', 'AUTH_REQUIRED'].includes(d.status) ? '已自动停用' : statusLabel[d.status] ?? d.status;
        return (
          <div className="space-y-1">
            <Badge variant={dead ? 'danger' : ready(d) ? 'success' : d.status === 'PENDING' ? 'warning' : 'info'}>{status}</Badge>
            <p className="text-xs text-[var(--color-muted-foreground)]" title={d.verified_at ? new Date(d.verified_at).toLocaleString('zh-CN') : ''}>
              {dead ? '分享失效' : d.pan_health === 'unknown' ? '需人工确认' : d.pan_health === 'healthy' ? '页面可访问' : '尚未检测'}
            </p>
          </div>
        );
      },
    },
    { key: 'actions', header: '操作', render: (d) => <div className="flex items-center gap-2"><Button size="sm" variant={d.status === 'PENDING' ? 'primary' : 'secondary'} onClick={() => startEdit(d)}>{d.status === 'PENDING' ? '填链接' : '编辑'}</Button><Button size="sm" variant="ghost" className="text-[var(--color-danger)] hover:text-[var(--color-danger)]" onClick={() => setDeleteTarget(d)}>删除</Button></div> },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="网盘分发管理"
        description="维护任务每 6 小时复查链接。确认失效后自动切换，恢复后重新展示。条件相同时，优先级数字越小越靠前。"
        actions={
          <>
            <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索项目 / 网盘" />
            <Button variant="secondary" loading={checking} onClick={() => void runLinkCheck()}>
              检测本页链接
            </Button>
            <Button onClick={openCreate}>新增网盘</Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {[{ label: '网盘总数', value: dists.length, color: 'text-[var(--color-foreground)]' }, { label: '待上传', value: pendingCount, color: 'text-[var(--color-warning)]' }, { label: '已就绪', value: dists.filter(ready).length, color: 'text-[var(--color-success)]' }].map((c) => (<div key={c.label} className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-4"><p className="text-sm text-[var(--color-muted-foreground)]">{c.label}</p><p className={`mt-1 text-2xl font-bold ${c.color}`}>{c.value}</p></div>))}
      </div>

      <Tabs items={tabs} activeKey={tab} onChange={(k) => setTab(k as TabKey)} className="mb-4" />

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`编辑分发 #${editing?.id ?? ''}`} size="lg" footer={<><Button variant="ghost" onClick={() => setEditing(null)}>取消</Button><Button loading={saving} onClick={saveEdit}>保存</Button></>}>
        {editing && (<div className="grid gap-3 sm:grid-cols-2">
          <Input type="number" min={0} max={9999} label="优先级" value={editing.sort_order} onChange={e=>setEditing({...editing, sort_order:Number(e.target.value)})}/>
          <label className="text-sm">发布状态
            <select className="mt-1 w-full rounded border border-[var(--color-border)] px-3 py-2" value={editing.status}
              onChange={e=>setEditing({...editing,status:e.target.value})}>
              {Object.entries(statusLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <Input label="网盘分享链接" value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value, status:editing.status === 'PENDING' && e.target.value.trim() ? 'READY' : editing.status })} placeholder="https://pan.quark.cn/s/..." /><Input label="提取码" value={editing.access_code} onChange={(e) => setEditing({ ...editing, access_code: e.target.value })} placeholder="abc123" /><div><label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">网盘类型</label><select value={editing.provider} onChange={(e) => setEditing({ ...editing, provider: e.target.value })} className="w-full rounded border border-[var(--color-border)] px-3 py-2 text-sm">{providerOptions()}</select></div></div>)}
      </Modal>

      <Modal open={creating} onClose={() => setCreating(false)} title="新增网盘渠道" footer={<><Button variant="ghost" onClick={() => setCreating(false)}>取消</Button><Button loading={saving} onClick={saveCreate}>添加</Button></>}>
        <div className="grid gap-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">选择项目</label>
            <input value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} placeholder="搜索项目" className="mb-2 w-full rounded border border-[var(--color-border)] px-3 py-2 text-sm focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]" />
            <select value={createForm.project_id || ''} onChange={(e) => setCreateForm({ ...createForm, project_id: Number(e.target.value) })} className="max-h-48 w-full rounded border border-[var(--color-border)] px-3 py-2 text-sm">
              <option value="">— 请选择项目 —</option>
              {projectOptions.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">共 {projectOptions.length} 个项目可选</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">网盘类型</label><select value={createForm.provider} onChange={(e) => setCreateForm({ ...createForm, provider: e.target.value })} className="w-full rounded border border-[var(--color-border)] px-3 py-2 text-sm">{providerOptions()}</select></div>
            <Input label="提取码" value={createForm.access_code} onChange={(e) => setCreateForm({ ...createForm, access_code: e.target.value })} placeholder="abc123（可选）" />
          </div>
          <Input type="number" min={0} max={9999} label="优先级" value={createForm.sort_order} onChange={e=>setCreateForm({...createForm, sort_order:Number(e.target.value)})}/>
          <Input label="网盘分享链接" value={createForm.url} onChange={(e) => setCreateForm({ ...createForm, url: e.target.value })} placeholder="https://pan.quark.cn/s/..." />
          <p className="text-xs text-[var(--color-muted-foreground)]">填写链接后即标记为「就绪」并在前台展示；留空则作为「待上传」任务暂存。</p>
        </div>
      </Modal>

      {loading ? <Table columns={panColumns} data={[]} loading /> : loadError ? <ErrorState message={loadError} onRetry={() => void reload()} /> : <><Table columns={panColumns} data={table.rows} rowKey={(d) => String(d.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} emptyText={tab === 'pending' ? '暂无待上传网盘' : '暂无网盘分发记录'} /><Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" /></>}

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除网盘渠道"
        message={deleteTarget ? `确定删除「${PAN_PROVIDER_LABELS[deleteTarget.provider as PanProvider] ?? deleteTarget.provider} · ${deleteTarget.project_name ?? `#${deleteTarget.project_id}`}」吗？` : ''}
        confirmText="删除"
        loading={deleting}
        onConfirm={() => void removeDist()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
