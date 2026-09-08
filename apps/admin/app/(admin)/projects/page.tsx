'use client';

import { useState } from 'react';
import {
  Badge,
  Button,
  Input,
  Table,
  Modal,
  EmptyState,
  Pagination,
  ConfirmDialog,
  Select,
  showToast,
  type Column,
} from '@cncopy/ui';
import { apiGet, apiPost, apiPatch, useApi } from '@/lib/api-client';
import { PackageIcon } from '../_components/icons';
import { useDataTable } from '@/lib/use-data-table';
import { validateFields, req, pattern, type FieldErrors } from '@/lib/form-validation';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import { ErrorState } from '../_components/ErrorState';

interface Project {
  id: number;
  key: string;
  name: string;
  github_owner: string | null;
  github_repo: string | null;
  official_url: string | null;
  docs_url: string | null;
  github_visibility: string;
  source_auth_mode: string;
  license_name: string | null;
  authorization_expires_at: string | null;
  status: string;
  created_at: string;
}

interface EditForm {
  name: string;
  key: string;
  official_url: string;
  docs_url: string;
  github_owner: string;
  github_repo: string;
  github_visibility: string;
  source_auth_mode: string;
  license_name: string;
  authorization_expires_at: string;
}

const VISIBILITY_LABEL: Record<string, string> = {
  PUBLIC: '公开',
  AUTH_REQUIRED: '需授权',
  DISABLED: '禁用',
};

function toDateInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function expiryBadge(iso: string | null) {
  if (!iso) return <span className="text-xs text-[var(--color-muted-foreground)]">—</span>;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return <span className="text-xs text-[var(--color-muted-foreground)]">—</span>;
  const days = Math.ceil((d.getTime() - Date.now()) / 86_400_000);
  if (days < 0) return <Badge variant="danger">已过期</Badge>;
  if (days <= 30) return <Badge variant="warning">{days} 天后到期</Badge>;
  return <span className="text-xs text-[var(--color-muted-foreground)]">{d.toISOString().slice(0, 10)}</span>;
}

export default function ProjectsPage() {
  const { data, loading, error: loadError, reload } = useApi<{ projects: Project[] }>(
    () => apiGet('/api/projects', { toast: false }),
    [],
  );
  const projects = data?.projects ?? [];
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ key: '', name: '', github_owner: '', github_repo: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState<Project | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [editErrors, setEditErrors] = useState<FieldErrors>({});
  const [disableTarget, setDisableTarget] = useState<Project | null>(null);
  const [toggling, setToggling] = useState(false);

  const table = useDataTable<Project>({
    data: projects,
    pageSize: 10,
    searchText: (p) => `${p.name} ${p.key} ${p.github_owner ?? ''} ${p.github_repo ?? ''}`,
    sortValue: (p, key) => {
      if (key === 'id') return p.id;
      if (key === 'name') return p.name;
      if (key === 'key') return p.key;
      if (key === 'status') return p.status;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  });

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    const errs = validateFields(form, [
      req('name', '项目名称'),
      req('key', '项目 Key'),
      pattern('key', '项目 Key', /^[a-z0-9-]+$/, '只能包含小写字母、数字、连字符'),
    ]);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      await apiPost('/api/projects', form);
      showToast('项目创建成功', 'success');
      setShowForm(false);
      setForm({ key: '', name: '', github_owner: '', github_repo: '' });
      setErrors({});
      void reload();
    } finally {
      setSaving(false);
    }
  }

  function startEdit(p: Project) {
    setEditing(p);
    setEditForm({
      name: p.name,
      key: p.key,
      official_url: p.official_url ?? '',
      docs_url: p.docs_url ?? '',
      github_owner: p.github_owner ?? '',
      github_repo: p.github_repo ?? '',
      github_visibility: p.github_visibility,
      source_auth_mode: p.source_auth_mode,
      license_name: p.license_name ?? '',
      authorization_expires_at: toDateInput(p.authorization_expires_at),
    });
    setEditErrors({});
  }

  async function saveEdit() {
    if (!editing || !editForm) return;
    const errs = validateFields(
      { name: editForm.name, key: editForm.key },
      [
        req('name', '项目名称'),
        req('key', '项目 Key'),
        pattern('key', '项目 Key', /^[a-z0-9-]+$/, '只能包含小写字母、数字、连字符'),
      ],
    );
    setEditErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      await apiPatch(`/api/projects/${editing.id}`, {
        name: editForm.name,
        key: editForm.key,
        official_url: editForm.official_url || null,
        docs_url: editForm.docs_url || null,
        github_owner: editForm.github_owner || null,
        github_repo: editForm.github_repo || null,
        github_visibility: editForm.github_visibility,
        source_auth_mode: editForm.source_auth_mode,
        license_name: editForm.license_name || null,
        authorization_expires_at: editForm.authorization_expires_at
          ? new Date(`${editForm.authorization_expires_at}T00:00:00Z`).toISOString()
          : null,
      });
      showToast('项目已更新', 'success');
      setEditing(null);
      setEditForm(null);
      void reload();
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus() {
    if (!disableTarget) return;
    setToggling(true);
    try {
      const next = disableTarget.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      await apiPatch(`/api/projects/${disableTarget.id}`, { status: next });
      showToast(next === 'ACTIVE' ? '项目已启用' : '项目已停用', 'success');
      setDisableTarget(null);
      void reload();
    } finally {
      setToggling(false);
    }
  }

  const columns: Column<Project>[] = [
    { key: 'id', header: 'ID', sortable: true, render: (p) => <span className="text-[var(--color-muted-foreground)]">#{p.id}</span> },
    { key: 'name', header: '名称', sortable: true, render: (p) => <span className="font-medium text-[var(--color-foreground)]">{p.name}</span> },
    { key: 'key', header: 'Key', sortable: true, render: (p) => <code className="rounded bg-[var(--color-background)] px-1.5 py-0.5 text-xs text-[var(--color-muted-foreground)]">{p.key}</code> },
    { key: 'github', header: 'GitHub', render: (p) => <span className="text-[var(--color-muted-foreground)]">{p.github_owner ?? '—'}/{p.github_repo ?? '—'}</span> },
    { key: 'visibility', header: '可见性', render: (p) => <span className="text-[var(--color-muted-foreground)]">{VISIBILITY_LABEL[p.github_visibility] ?? p.github_visibility}</span> },
    { key: 'expiry', header: '授权到期', render: (p) => expiryBadge(p.authorization_expires_at) },
    { key: 'status', header: '状态', sortable: true, render: (p) => <Badge variant={p.status === 'ACTIVE' ? 'success' : 'warning'}>{p.status === 'ACTIVE' ? '正常' : p.status}</Badge> },
    {
      key: 'actions',
      header: '操作',
      render: (p) => (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => startEdit(p)}>编辑</Button>
          <Button size="sm" variant={p.status === 'ACTIVE' ? 'outline' : 'secondary'} onClick={() => setDisableTarget(p)}>
            {p.status === 'ACTIVE' ? '停用' : '启用'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="项目管理"
        description="管理平台上的所有项目"
        actions={
          <>
            <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索名称 / Key / GitHub" />
            <Button onClick={() => setShowForm(true)}>新建项目</Button>
          </>
        }
      />

      <Modal open={showForm} onClose={() => setShowForm(false)} title="新建项目" size="lg" footer={<><Button variant="ghost" onClick={() => setShowForm(false)}>取消</Button><Button loading={saving} onClick={createProject}>创建</Button></>}>
        <form onSubmit={createProject} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="项目 Key" value={form.key} error={errors.key} onChange={(e) => setForm({ ...form, key: e.target.value })} required placeholder="my-project" />
            <Input label="项目名称" value={form.name} error={errors.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="My Project" />
            <Input label="GitHub Owner" value={form.github_owner} onChange={(e) => setForm({ ...form, github_owner: e.target.value })} placeholder="owner" />
            <Input label="GitHub Repo" value={form.github_repo} onChange={(e) => setForm({ ...form, github_repo: e.target.value })} placeholder="repo" />
          </div>
        </form>
      </Modal>

      {/* 编辑弹窗 */}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`编辑项目 — ${editing?.name ?? ''}`} size="lg" footer={<><Button variant="ghost" onClick={() => setEditing(null)}>取消</Button><Button loading={saving} onClick={() => void saveEdit()}>保存</Button></>}>
        {editForm && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="项目 Key" value={editForm.key} error={editErrors.key} onChange={(e) => setEditForm({ ...editForm, key: e.target.value })} />
            <Input label="项目名称" value={editForm.name} error={editErrors.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            <Input label="官方地址" value={editForm.official_url} onChange={(e) => setEditForm({ ...editForm, official_url: e.target.value })} placeholder="https://…" />
            <Input label="官方文档" value={editForm.docs_url} onChange={(e) => setEditForm({ ...editForm, docs_url: e.target.value })} placeholder="https://…/docs" />
            <Input label="许可名称" value={editForm.license_name} onChange={(e) => setEditForm({ ...editForm, license_name: e.target.value })} placeholder="MIT / GPL…" />
            <Input label="授权到期" type="date" value={editForm.authorization_expires_at} onChange={(e) => setEditForm({ ...editForm, authorization_expires_at: e.target.value })} />
            <Input label="GitHub Owner" value={editForm.github_owner} onChange={(e) => setEditForm({ ...editForm, github_owner: e.target.value })} placeholder="owner" />
            <Input label="GitHub Repo" value={editForm.github_repo} onChange={(e) => setEditForm({ ...editForm, github_repo: e.target.value })} placeholder="repo" />
            <Select label="可见性" value={editForm.github_visibility} onChange={(e) => setEditForm({ ...editForm, github_visibility: e.target.value })} options={[{ value: 'PUBLIC', label: '公开' }, { value: 'AUTH_REQUIRED', label: '需授权' }, { value: 'DISABLED', label: '禁用' }]} />
            <Select label="源码访问" value={editForm.source_auth_mode} onChange={(e) => setEditForm({ ...editForm, source_auth_mode: e.target.value })} options={[{ value: 'NONE', label: '无' }, { value: 'GITHUB_TOKEN', label: 'GitHub Token' }, { value: 'GITHUB_APP', label: 'GitHub App' }]} />
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!disableTarget}
        title={disableTarget?.status === 'ACTIVE' ? '停用项目' : '启用项目'}
        message={disableTarget ? `确定${disableTarget.status === 'ACTIVE' ? '停用' : '启用'}项目「${disableTarget.name}」吗?` : ''}
        confirmText={disableTarget?.status === 'ACTIVE' ? '停用' : '启用'}
        loading={toggling}
        danger={disableTarget?.status === 'ACTIVE'}
        onConfirm={() => void toggleStatus()}
        onCancel={() => setDisableTarget(null)}
      />

      {loading ? <Table columns={columns} data={[]} loading /> :
        loadError ? <ErrorState message={loadError} onRetry={() => void reload()} /> :
        projects.length === 0 ? <EmptyState icon={<PackageIcon className="h-5 w-5" />} title="暂无项目" description="创建第一个项目开始使用" /> :
        <>
          <Table columns={columns} data={table.rows} rowKey={(p) => String(p.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      }
    </div>
  );
}
