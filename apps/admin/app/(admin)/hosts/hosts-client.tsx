'use client';

import { ResourceSelect } from '@/components/ResourceSelect';
import { useSiteDirectory, type SiteSummary } from '@/lib/use-site-directory';
import type { ProjectSummary } from '@/lib/project-classification';

import { useState } from 'react';
import { Badge, Button, Input, Table, Modal, EmptyState, Select, Pagination, ConfirmDialog, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPost, apiPatch, apiDelete, useApi } from '@/lib/api-client';
import { LinkIcon } from '../_components/icons';
import { ProjectLabels, useProjectTable } from '../_components/ProjectClassification';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import { ErrorState } from '../_components/ErrorState';
import { validateFields, req, type FieldErrors } from '@/lib/form-validation';

interface Host { id: number; site_id: number; hostname: string; host_type: string; is_canonical: boolean; enabled: boolean; }
interface EditForm {
  site_id: string;
  hostname: string;
  host_type: string;
  is_canonical: boolean;
  enabled: boolean;
}

export interface HostsInitialData {
  hosts: Host[];
  directory: {
    sites: SiteSummary[];
    projects: ProjectSummary[];
  };
}

export function HostsClient({ initialData }: { initialData?: HostsInitialData | null } = {}) {
  const { data: hostsData, loading, error: loadError, reload } = useApi<{ hosts: Host[] }>(
    () => apiGet('/api/hosts', { toast: false }),
    [],
    { initialData: initialData ? { hosts: initialData.hosts } : null },
  );
  const hosts = hostsData?.hosts ?? [];
  const directory = useSiteDirectory(initialData?.directory ?? null);
  const sites = directory.data?.sites ?? [];
  const bySite = new Map(sites.map((s) => [s.id, s]));
  const byProject = new Map(directory.data?.projects.map((p) => [p.id, p]));
  const projectOf = (h: Host) => {
    const site = bySite.get(h.site_id);
    return site && byProject.get(site.project_id);
  };
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ site_id: '', hostname: '', host_type: 'PRIMARY', is_canonical: true, enabled: true });
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState<Host | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [editErrors, setEditErrors] = useState<FieldErrors>({});
  const [deleteTarget, setDeleteTarget] = useState<Host | null>(null);
  const [deleting, setDeleting] = useState(false);

  const siteName = (siteId: number) => {
    const s = bySite.get(siteId);
    return s ? `${s.name_zh ?? s.domain}` : `#${siteId}`;
  };

  const table = useProjectTable<Host>({
    data: hosts,
    pageSize: 15,
    searchText: (h) => `${h.hostname} ${siteName(h.site_id)}`,
    sortValue: (h, key) => {
      if (key === 'id') return h.id;
      if (key === 'hostname') return h.hostname;
      if (key === 'type') return h.host_type;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  }, projectOf);

  const [binding, setBinding] = useState('');
  async function verifyBinding(saved: Host) {
    try {
      const current = await apiGet<Host>('/api/hosts/' + saved.id, { toast:false });
      const matches = current.site_id === saved.site_id && current.hostname === saved.hostname &&
        current.enabled === saved.enabled && current.host_type === saved.host_type && current.is_canonical === saved.is_canonical;
      setBinding(matches
        ? '已复核平台绑定 · ' + current.hostname + ' → ' + siteName(current.site_id) + ' · ' +
          (current.enabled ? '已启用' : '已停用') + '。前台下次解析即生效，外部 DNS 和证书需单独核对。'
        : '绑定已被其他操作修改，请刷新核对。');
    } catch {
      setBinding('绑定已保存，未能复核，请刷新列表核对。');
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const errs = validateFields(form, [
      req('site_id', '站点'),
      req('hostname', '域名'),
    ]);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      const saved = await apiPost<Host>('/api/hosts', {
        site_id: Number(form.site_id),
        hostname: form.hostname,
        host_type: form.host_type,
        is_canonical: form.is_canonical,
        enabled: form.enabled,
      });
      await verifyBinding(saved);
      showToast('域名已添加', 'success');
      setShowCreate(false);
      setForm({ site_id: '', hostname: '', host_type: 'PRIMARY', is_canonical: true, enabled: true });
      setErrors({});
      void reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败');
    } finally {
      setSaving(false);
    }
  }

  const typeLabel: Record<string, string> = { PRIMARY: '主域名', ALIAS: '别名', DOWNLOAD: '下载' };

  function startEdit(h: Host) {
    setEditing(h);
    setEditForm({
      site_id: String(h.site_id),
      hostname: h.hostname,
      host_type: h.host_type,
      is_canonical: h.is_canonical,
      enabled: h.enabled,
    });
    setEditErrors({});
  }

  async function saveEdit() {
    if (!editing || !editForm) return;
    const errs = validateFields(
      { site_id: editForm.site_id, hostname: editForm.hostname },
      [req('site_id', '站点'), req('hostname', '域名')],
    );
    setEditErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      const saved = await apiPatch<Host>(`/api/hosts/${editing.id}`, {
        site_id: Number(editForm.site_id),
        hostname: editForm.hostname,
        host_type: editForm.host_type,
        is_canonical: editForm.is_canonical,
        enabled: editForm.enabled,
      });
      await verifyBinding(saved);
      showToast('域名已更新', 'success');
      setEditing(null);
      setEditForm(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/hosts/${deleteTarget.id}`);
      setBinding(deleteTarget.hostname + ' 的绑定已删除。');
      showToast('域名已删除', 'success');
      setDeleteTarget(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setDeleting(false);
    }
  }

  const columns: Column<Host>[] = [
    { key: 'id', header: 'ID', sortable: true, render: (h) => <span className="text-[var(--color-muted-foreground)]">#{h.id}</span> },
    { key: 'hostname', header: '域名', sortable: true, render: (h) => <code className="text-sm">{h.hostname}</code> },
    { key: 'site', header: '站点 / 项目', render: (h) => (
      <div className="min-w-36">
        <span>{siteName(h.site_id)}</span>
        <div className="mt-1 text-xs text-[var(--color-muted-foreground)]">{projectOf(h)?.name}</div>
        <ProjectLabels project={projectOf(h)} />
      </div>
    ) },
    { key: 'type', header: '类型', sortable: true, render: (h) => <Badge variant={h.host_type === 'PRIMARY' ? 'info' : h.host_type === 'DOWNLOAD' ? 'success' : 'default'}>{typeLabel[h.host_type] ?? h.host_type}</Badge> },
    { key: 'status', header: '状态', render: (h) => <><Badge variant={h.enabled ? 'success' : 'danger'}>{h.enabled ? '启用' : '禁用'}</Badge>{h.is_canonical && <span className="ml-1 text-xs text-[var(--color-primary)]">主</span>}</> },
    {
      key: 'actions',
      header: '操作',
      render: (h) => (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => startEdit(h)}>编辑</Button>
          <Button size="sm" variant="outline" onClick={() => setDeleteTarget(h)}>删除</Button>
        </div>
      ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="域名管理"
        description="管理各站点的域名绑定与类型"
        actions={
          <>
            <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索域名、站点、项目或标签" />
            <Button onClick={() => setShowCreate(true)}>添加域名</Button>
          </>
        }
      />

      {binding && <p role="status" className="my-3 break-words text-sm">{binding}</p>}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="添加域名" footer={<><Button variant="ghost" onClick={() => setShowCreate(false)}>取消</Button><Button loading={saving} onClick={create}>创建</Button></>}>
        <form onSubmit={create} className="space-y-4">
          <ResourceSelect kind="站点" placeholder="选择站点" label="站点" value={form.site_id} error={errors.site_id} onChange={(value) => setForm({ ...form, site_id: value })} options={directory.options} required />
          <Input label="域名" value={form.hostname} error={errors.hostname} onChange={(e) => setForm({ ...form, hostname: e.target.value })} placeholder="dl.example.cn" required />
          <Select label="类型" value={form.host_type} onChange={(e) => setForm({ ...form, host_type: e.target.value })} options={[{ value: 'PRIMARY', label: 'PRIMARY - 主域名' }, { value: 'ALIAS', label: 'ALIAS - 别名' }, { value: 'DOWNLOAD', label: 'DOWNLOAD - 下载域名' }]} />
          <div className="flex gap-4"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_canonical} onChange={(e) => setForm({ ...form, is_canonical: e.target.checked })} />主域名</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />启用</label></div>
          {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
        </form>
      </Modal>

      {directory.data && hosts.length > 0 && table.filters}
      {directory.loading ? <Table columns={columns} data={[]} loading /> :
        directory.error ? <ErrorState message={directory.error} onRetry={() => void directory.reload()} /> :
        loading ? <Table columns={columns} data={[]} loading /> : loadError ? <ErrorState message={loadError} onRetry={() => void reload()} /> : hosts.length === 0 ? <EmptyState icon={<LinkIcon className="h-5 w-5" />} title="暂无域名" description="添加域名绑定到站点" /> : <><Table columns={columns} data={table.rows} rowKey={(h) => String(h.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} /><Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" /></>}

      {/* 编辑弹窗 */}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`编辑域名 — ${editing?.hostname ?? ''}`} footer={<><Button variant="ghost" onClick={() => setEditing(null)}>取消</Button><Button loading={saving} onClick={() => void saveEdit()}>保存</Button></>}>
        {editForm && (
          <div className="space-y-4">
            <ResourceSelect kind="站点" placeholder="选择站点" label="站点 / 项目" value={editForm.site_id} error={editErrors.site_id} onChange={(value) => setEditForm({ ...editForm, site_id: value })} options={directory.options} required />
            <Input label="域名" value={editForm.hostname} error={editErrors.hostname} onChange={(e) => setEditForm({ ...editForm, hostname: e.target.value })} />
            <Select label="类型" value={editForm.host_type} onChange={(e) => setEditForm({ ...editForm, host_type: e.target.value })} options={[{ value: 'PRIMARY', label: 'PRIMARY - 主域名' }, { value: 'ALIAS', label: 'ALIAS - 别名' }, { value: 'DOWNLOAD', label: 'DOWNLOAD - 下载域名' }]} />
            <div className="flex gap-4">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editForm.is_canonical} onChange={(e) => setEditForm({ ...editForm, is_canonical: e.target.checked })} />主域名</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editForm.enabled} onChange={(e) => setEditForm({ ...editForm, enabled: e.target.checked })} />启用</label>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除域名"
        message={deleteTarget ? `确定删除域名「${deleteTarget.hostname}」吗?此操作不可撤销。` : ''}
        confirmText="删除"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}