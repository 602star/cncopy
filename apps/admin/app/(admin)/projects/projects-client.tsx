'use client';

import { useMemo, useState } from 'react';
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
import { MAX_BATCH, parseTags, type Classification, type ManagedProject } from '@/lib/project-classification';
import { ProjectLabels, useProjectTable } from '../_components/ProjectClassification';
import { ClassificationManager } from './ClassificationManager';
import { BatchClassification, ClassificationFields, tagError } from './ClassificationFields';
import { validateFields, req, pattern, type FieldErrors } from '@/lib/form-validation';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import { ErrorState } from '../_components/ErrorState';

interface Project extends ManagedProject {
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
  group_name: string;
  tags: string;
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

export interface ProjectsInitialData {
  projects: Project[];
  classifications: Classification[];
}

export function ProjectsClient({ initialData }: { initialData?: ProjectsInitialData | null } = {}) {
  const { data, loading, error: loadError, reload } = useApi<ProjectsInitialData>(
    () => apiGet('/api/projects?include=classifications', { toast: false }),
    [],
    { initialData },
  );
  const projects = data?.projects ?? [];
  const [manageOpen, setManageOpen] = useState(false);
  const choices = useMemo(() => {
    const items = data?.classifications ?? [];
    const collator = new Intl.Collator('zh-CN');
    const names = (kind: Classification['kind']) => items.filter((item) => item.kind === kind)
      .map((item) => item.name).sort(collator.compare);
    return { groups: names('group'), tags: names('tag') };
  }, [data]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ key: '', name: '', github_owner: '', github_repo: '', group_name: '', tags: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState<Project | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [editErrors, setEditErrors] = useState<FieldErrors>({});
  const [disableTarget, setDisableTarget] = useState<Project | null>(null);
  const [toggling, setToggling] = useState(false);

  const [selected, setSelected] = useState(new Set<number>());
  const [batchOpen, setBatchOpen] = useState(false);
  const clearSelection = () => setSelected(new Set<number>());
  const table = useProjectTable<Project>({
    data: projects,
    pageSize: 10,
    searchText: (p) => `${p.github_owner ?? ''} ${p.github_repo ?? ''}`,
    sortValue: (p, key) => {
      if (key === 'id') return p.id;
      if (key === 'name') return p.name;
      if (key === 'key') return p.key;
      if (key === 'status') return p.status;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  }, (p) => p, clearSelection);

  function toggleSelection(ids: number[]) {
    const next = new Set(selected);
    const remove = ids.every((id) => next.has(id));
    for (const id of ids) {
      if (remove) next.delete(id);
      else next.add(id);
    }
    if (next.size > MAX_BATCH) {
      showToast(`每次最多选择 ${MAX_BATCH} 个项目`, 'error');
      return;
    }
    setSelected(next);
  }

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    const errs = validateFields(form, [
      req('name', '项目名称'),
      req('key', '项目 Key'),
      pattern('key', '项目 Key', /^[a-z0-9-]+$/, '只能包含小写字母、数字、连字符'),
    ]);
    setErrors(errs);
    if (Object.keys(errs).length > 0 || tagError(form.tags)) return;
    setSaving(true);
    try {
      await apiPost('/api/projects', { ...form, tags: parseTags(form.tags) });
      showToast('项目创建成功', 'success');
      setShowForm(false);
      setForm({ key: '', name: '', github_owner: '', github_repo: '', group_name: '', tags: '' });
      setErrors({});
      table.resetFilters();
      void reload();
    } catch {
      // api-client 已显示错误。
    } finally {
      setSaving(false);
    }
  }

  function startEdit(p: Project) {
    setEditing(p);
    setEditForm({
      group_name: p.group_name ?? '',
      tags: p.tags.join('，'),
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
    if (Object.keys(errs).length > 0 || tagError(editForm.tags)) return;
    setSaving(true);
    try {
      await apiPatch(`/api/projects/${editing.id}`, {
        ...(editForm.group_name.trim() !== (editing.group_name ?? '') ? { group_name: editForm.group_name.trim() || null } : {}),
        ...(editForm.tags !== editing.tags.join('，') ? { tags: parseTags(editForm.tags) } : {}),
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
      clearSelection();
      void reload();
    } catch {
      // api-client 已显示错误。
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
    { key: 'select', header: '', render: (p) => (
      <input type="checkbox" aria-label={`选择项目 ${p.name}`} checked={selected.has(p.id)}
        onChange={() => toggleSelection([p.id])} />
    ) },
    { key: 'id', header: 'ID', sortable: true, render: (p) => <span className="text-[var(--color-muted-foreground)]">#{p.id}</span> },
    { key: 'name', header: '名称', sortable: true, render: (p) => <div className="min-w-32 max-w-52 break-words"><span className="font-medium">{p.name}</span><ProjectLabels project={p} /></div> },
    { key: 'key', header: 'Key', sortable: true, render: (p) => <code title={p.key} className="inline-block max-w-36 truncate rounded bg-[var(--color-background)] px-1.5 py-0.5 text-xs text-[var(--color-muted-foreground)]">{p.key}</code> },
    { key: 'github', header: 'GitHub', render: (p) => {
      const repo = [p.github_owner, p.github_repo].filter(Boolean).join('/');
      return <span title={repo} className="block max-w-40 truncate text-[var(--color-muted-foreground)]">{repo || '—'}</span>;
    } },
    { key: 'visibility', className: 'whitespace-nowrap', header: '可见性', render: (p) => <span className="text-[var(--color-muted-foreground)]">{VISIBILITY_LABEL[p.github_visibility] ?? p.github_visibility}</span> },
    { key: 'expiry', className: 'whitespace-nowrap', header: '授权到期', render: (p) => expiryBadge(p.authorization_expires_at) },
    { key: 'status', className: 'whitespace-nowrap', header: '状态', sortable: true, render: (p) => <Badge variant={p.status === 'ACTIVE' ? 'success' : 'warning'}>{p.status === 'ACTIVE' ? '正常' : p.status}</Badge> },
    {
      key: 'actions',
      className: 'whitespace-nowrap',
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
        description="在这里维护分组和标签，关联站点和域名会自动跟随。"
        actions={
          <>
            <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索项目、分组或标签" />
            <Button variant="secondary" disabled={loading || !!loadError} onClick={() => setManageOpen(true)}>管理分组和标签</Button>
            <Button onClick={() => setShowForm(true)}>新建项目</Button>
          </>
        }
      />

      {projects.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          {table.filters}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" disabled={!table.rows.length}
              onClick={() => toggleSelection(table.rows.map((p) => p.id))}>
              {table.rows.length && table.rows.every((p) => selected.has(p.id)) ? '取消全选本页' : '全选本页'}
            </Button>
            <Button size="sm" disabled={!selected.size} onClick={() => setBatchOpen(true)}>
              批量整理{selected.size ? `（${selected.size}）` : ''}
            </Button>
            {selected.size > 0 && <Button size="sm" variant="ghost" onClick={clearSelection}>取消选择</Button>}
          </div>
        </div>
      )}

      {manageOpen && <ClassificationManager
        projects={projects}
        choices={choices}
        onClose={() => setManageOpen(false)}
        onView={(item) => { table.showClassification(item); setManageOpen(false); }}
        onReload={reload}
        onChange={(item, target) => { clearSelection(); table.followClassification(item, target); }}
        error={loadError}
      />}

      {batchOpen && <BatchClassification ids={[...selected]} choices={choices}
        onClose={() => setBatchOpen(false)}
        onSaved={() => { setBatchOpen(false); clearSelection(); void reload(); }} />}

      <Modal open={showForm} onClose={() => setShowForm(false)} title="新建项目" size="lg" footer={<><Button variant="ghost" onClick={() => setShowForm(false)}>取消</Button><Button loading={saving} onClick={createProject}>创建</Button></>}>
        <form onSubmit={createProject} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="项目 Key" value={form.key} error={errors.key} onChange={(e) => setForm({ ...form, key: e.target.value })} required placeholder="my-project" />
            <Input label="项目名称" value={form.name} error={errors.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="My Project" />
            <ClassificationFields choices={choices} group={form.group_name} tags={form.tags}
              onGroup={(group_name) => setForm({ ...form, group_name })}
              onTags={(tags) => setForm({ ...form, tags })} />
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
            <ClassificationFields choices={choices} group={editForm.group_name} tags={editForm.tags}
              onGroup={(group_name) => setEditForm({ ...editForm, group_name })}
              onTags={(tags) => setEditForm({ ...editForm, tags })} />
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
