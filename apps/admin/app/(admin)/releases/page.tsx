'use client';

import { useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Skeleton,
  Table,
  Modal,
  Select,
  Pagination,
  ConfirmDialog,
  Input,
  showToast,
  type Column,
} from '@cncopy/ui';
import { apiDelete, apiGet, apiPatch, apiPost, useApi } from '@/lib/api-client';
import { useDataTable } from '@/lib/use-data-table';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import { ErrorState } from '../_components/ErrorState';

interface ReleaseRow {
  id: number;
  project_id: number;
  project_name: string;
  github_release_id: number | null;
  tag: string;
  name: string | null;
  published_at: string | null;
  prerelease: boolean;
  draft: boolean;
  status: string;
  source: string;
  asset_count: number;
}

interface AssetRow {
  id: number;
  name: string;
  size: number;
  content_type: string | null;
  digest: string | null;
  browser_download_url: string;
  github_asset_id: number | null;
}

interface ReleaseDetail {
  release: { id: number; project_id: number; tag: string; name: string | null; body: string | null; status: string; source: string };
  assets: AssetRow[];
}

interface Project {
  id: number;
  name: string;
}

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: '正常',
  PRERELEASE: '预发布',
  DRAFT: '草稿',
  SUSPECTED_REMOVED: '疑似移除',
  REMOVED: '已移除',
  ARCHIVED: '已归档',
};

const SOURCE_LABEL: Record<string, string> = {
  GITHUB: 'GitHub',
  MANUAL: '手动',
};

function statusVariant(status: string): 'success' | 'info' | 'warning' | 'danger' | 'default' {
  if (status === 'ACTIVE') return 'success';
  if (status === 'PRERELEASE') return 'info';
  if (status === 'SUSPECTED_REMOVED' || status === 'DRAFT') return 'warning';
  if (status === 'REMOVED') return 'danger';
  return 'default';
}

function sourceVariant(source: string): 'success' | 'info' | 'default' {
  if (source === 'MANUAL') return 'info';
  if (source === 'GITHUB') return 'success';
  return 'default';
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function ReleasesPage() {
  const { data: projectsData } = useApi<{ projects: Project[] }>(
    () => apiGet('/api/projects', { toast: false }),
    [],
  );
  const projects = projectsData?.projects ?? [];

  const [projectId, setProjectId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [draftSummary, setDraftSummary] = useState<{ text: string; mode: string } | null>(null);
  const [generatingDraft, setGeneratingDraft] = useState(false);

  async function generateSummaryDraft(releaseId: number) {
    setGeneratingDraft(true);
    setDraftSummary(null);
    try {
      const res = await apiPost<{ tag: string; draft: string; mode: string }>(
        `/api/releases/${releaseId}/summary-draft`,
        {},
      );
      setDraftSummary({ text: res.draft, mode: res.mode });
      showToast(res.mode === 'llm' ? '已通过 LLM 生成中文摘要草稿' : '已基于模板生成中文摘要草稿', 'success');
    } catch {
      // 错误 toast 已由 api-client 统一处理
    } finally {
      setGeneratingDraft(false);
    }
  }

  const { data, loading, error: loadError, reload } = useApi<{ releases: ReleaseRow[] }>(() => {
    const params = new URLSearchParams();
    if (projectId) params.set('project_id', projectId);
    if (statusFilter) params.set('status', statusFilter);
    const qs = params.toString();
    return apiGet(`/api/releases${qs ? `?${qs}` : ''}`, { toast: false });
  }, [projectId, statusFilter]);
  const releases = data?.releases ?? [];

  const table = useDataTable<ReleaseRow>({
    data: releases,
    pageSize: 15,
    searchText: (r) => `${r.tag} ${r.name ?? ''} ${r.project_name}`,
    sortValue: (r, key) => {
      if (key === 'id') return r.id;
      if (key === 'tag') return r.tag;
      if (key === 'project_name') return r.project_name;
      if (key === 'published_at') return r.published_at ? new Date(r.published_at).getTime() : 0;
      if (key === 'status') return r.status;
      return null;
    },
    initialSort: { key: 'published_at', dir: 'desc' },
  });

  const [detail, setDetail] = useState<ReleaseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<ReleaseRow | null>(null);
  const [archiving, setArchiving] = useState(false);

  // 新建版本
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ project_id: '', tag: '', name: '', body: '', prerelease: false });
  const [creating, setCreating] = useState(false);

  // 上传
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // 删除资产
  const [deleteAssetTarget, setDeleteAssetTarget] = useState<{ releaseId: number; assetId: number; name: string } | null>(null);
  const [deletingAsset, setDeletingAsset] = useState(false);

  async function viewDetail(r: ReleaseRow) {
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await apiGet<ReleaseDetail>(`/api/releases/${r.id}`, { toast: false }));
    } catch {
      // 错误已 toast。
    } finally {
      setDetailLoading(false);
    }
  }

  async function refreshDetail(releaseId: number) {
    setDetail(await apiGet<ReleaseDetail>(`/api/releases/${releaseId}`, { toast: false }));
  }

  async function confirmArchive() {
    if (!archiveTarget) return;
    setArchiving(true);
    try {
      const nextStatus = archiveTarget.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED';
      await apiPatch(`/api/releases/${archiveTarget.id}`, { status: nextStatus });
      showToast(nextStatus === 'ARCHIVED' ? '已归档' : '已恢复', 'success');
      setArchiveTarget(null);
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setArchiving(false);
    }
  }

  async function submitCreate() {
    if (!createForm.project_id || !createForm.tag.trim()) {
      showToast('请选择项目并填写版本号', 'error');
      return;
    }
    setCreating(true);
    try {
      await apiPost('/api/releases', {
        project_id: Number(createForm.project_id),
        tag: createForm.tag.trim(),
        name: createForm.name.trim() || null,
        body: createForm.body.trim() || null,
        prerelease: createForm.prerelease,
      });
      showToast('已创建手动版本', 'success');
      setCreateOpen(false);
      setCreateForm({ project_id: '', tag: '', name: '', body: '', prerelease: false });
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setCreating(false);
    }
  }

  function pickFile() {
    fileInputRef.current?.click();
  }

  async function onFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      await uploadAsset(detail.release.id, file, (p) => setUploadProgress(p));
      showToast('上传成功', 'success');
      await refreshDetail(detail.release.id);
      void reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '上传失败', 'error');
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  async function confirmDeleteAsset() {
    if (!deleteAssetTarget) return;
    setDeletingAsset(true);
    try {
      await apiDelete(`/api/releases/${deleteAssetTarget.releaseId}/assets/${deleteAssetTarget.assetId}`);
      showToast('已删除资产', 'success');
      const id = deleteAssetTarget.releaseId;
      setDeleteAssetTarget(null);
      if (detail) {
        await refreshDetail(id);
        void reload();
      }
    } catch {
      // 错误已 toast。
    } finally {
      setDeletingAsset(false);
    }
  }

  const columns: Column<ReleaseRow>[] = [
    { key: 'tag', header: '版本', sortable: true, render: (r) => <code className="text-xs text-[var(--color-muted-foreground)]">{r.tag}</code> },
    { key: 'name', header: '名称', render: (r) => <span className="font-medium text-[var(--color-foreground)]">{r.name ?? '—'}</span> },
    { key: 'project_name', header: '项目', sortable: true, render: (r) => <span className="text-[var(--color-muted-foreground)]">{r.project_name}</span> },
    { key: 'source', header: '来源', render: (r) => <Badge variant={sourceVariant(r.source)}>{SOURCE_LABEL[r.source] ?? r.source}</Badge> },
    { key: 'published_at', header: '发布时间', sortable: true, render: (r) => <span className="text-xs text-[var(--color-muted-foreground)]">{r.published_at ? new Date(r.published_at).toLocaleDateString('zh-CN') : '—'}</span> },
    { key: 'status', header: '状态', sortable: true, render: (r) => <Badge variant={statusVariant(r.status)}>{STATUS_LABEL[r.status] ?? r.status}</Badge> },
    { key: 'asset_count', header: '资产数', render: (r) => <span className="text-[var(--color-muted-foreground)]">{r.asset_count}</span> },
    {
      key: 'actions',
      header: '操作',
      render: (r) => (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void viewDetail(r)}>详情</Button>
          <Button
            size="sm"
            variant={r.status === 'ARCHIVED' ? 'secondary' : 'outline'}
            onClick={() => setArchiveTarget(r)}
          >
            {r.status === 'ARCHIVED' ? '恢复' : '归档'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="发布管理"
        description="查看与管理各项目的 Release 与资产（支持 GitHub 同步与手动上传）"
        actions={<Button onClick={() => setCreateOpen(true)}>新建版本</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          options={[{ value: '', label: '全部项目' }, ...projects.map((p) => ({ value: String(p.id), label: `${p.name} (#${p.id})` }))]}
        />
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          options={[
            { value: '', label: '全部状态' },
            { value: 'ACTIVE', label: '正常' },
            { value: 'PRERELEASE', label: '预发布' },
            { value: 'ARCHIVED', label: '已归档' },
            { value: 'REMOVED', label: '已移除' },
          ]}
        />
        <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索版本 / 名称 / 项目" />
      </div>

      {loading ? (
        <Table columns={columns} data={[]} loading />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : releases.length === 0 ? (
        <Card><p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无 Release</p></Card>
      ) : (
        <>
          <Table columns={columns} data={table.rows} rowKey={(r) => String(r.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      )}

      {/* 新建版本弹窗 */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="新建手动版本" size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>取消</Button>
            <Button loading={creating} onClick={() => void submitCreate()}>创建</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Select
            label="项目"
            value={createForm.project_id}
            onChange={(e) => setCreateForm((f) => ({ ...f, project_id: e.target.value }))}
            options={[{ value: '', label: '请选择项目' }, ...projects.map((p) => ({ value: String(p.id), label: `${p.name} (#${p.id})` }))]}
          />
          <Input
            label="版本号 (tag)"
            value={createForm.tag}
            onChange={(e) => setCreateForm((f) => ({ ...f, tag: e.target.value }))}
            placeholder="例如 v1.0.0"
          />
          <Input
            label="名称（可选）"
            value={createForm.name}
            onChange={(e) => setCreateForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="发布名称"
          />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-[var(--color-muted-foreground)]">更新说明（可选）</label>
            <textarea
              value={createForm.body}
              onChange={(e) => setCreateForm((f) => ({ ...f, body: e.target.value }))}
              rows={3}
              placeholder="本次版本说明"
              className="rounded-md border border-[var(--color-border)] px-3 py-2 text-sm focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-[var(--color-muted-foreground)]">
            <input
              type="checkbox"
              checked={createForm.prerelease}
              onChange={(e) => setCreateForm((f) => ({ ...f, prerelease: e.target.checked }))}
            />
            预发布版本
          </label>
        </div>
      </Modal>

      {/* 详情弹窗 */}
      <Modal open={!!detail || detailLoading} onClose={() => setDetail(null)} title={`Release 详情 — ${detail?.release.tag ?? ''}`} size="xl">
        {detailLoading ? (
          <div className="space-y-2 py-4" aria-busy="true">{Array.from({ length: 5 }).map((_, i) => (<Skeleton key={i} variant="rect" height="2.5rem" />))}</div>
        ) : detail ? (
          <div>
            <div className="mb-4 flex items-center justify-between">
              <div>
                <p className="font-medium text-[var(--color-foreground)]">{detail.release.name ?? detail.release.tag}</p>
                <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                  状态: {STATUS_LABEL[detail.release.status] ?? detail.release.status} · 来源:{' '}
                  <Badge variant={sourceVariant(detail.release.source)}>{SOURCE_LABEL[detail.release.source] ?? detail.release.source}</Badge>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={generatingDraft}
                  onClick={() => void generateSummaryDraft(detail.release.id)}
                >
                  生成中文摘要草稿
                </Button>
                {detail.release.source === 'MANUAL' && (
                  <>
                    <input ref={fileInputRef} type="file" className="hidden" onChange={(e) => void onFileChosen(e)} />
                    <Button size="sm" loading={uploading} onClick={pickFile}>
                      {uploading ? `上传中 ${uploadProgress}%` : '上传文件'}
                    </Button>
                  </>
                )}
              </div>
            </div>
            {draftSummary ? (
              <div className="mb-4 rounded-md border border-[var(--color-primary)]/40 bg-[var(--color-background)] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--color-foreground)]">
                    中文更新摘要草稿（{draftSummary.mode === 'llm' ? 'LLM 提炼' : '结构化模板'} · 人工核对后可粘贴至「内容管理 → 版本中文摘要」）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        .writeText(draftSummary.text)
                        .then(() => showToast('摘要草稿已复制', 'success'))
                        .catch(() => showToast('复制失败', 'error'));
                    }}
                    className="rounded border border-[var(--color-border)] px-2 py-0.5 text-xs text-[var(--color-foreground)] hover:border-[var(--color-primary)]"
                  >
                    复制草稿
                  </button>
                </div>
                <textarea
                  value={draftSummary.text}
                  onChange={(e) => setDraftSummary({ ...draftSummary, text: e.target.value })}
                  rows={3}
                  className="w-full rounded border border-[var(--color-border)] bg-[var(--color-card-background)] px-2.5 py-1.5 text-xs text-[var(--color-foreground)] focus:border-[var(--color-primary)] focus:outline-none"
                />
              </div>
            ) : null}
            <div className="max-h-96 overflow-y-auto">
              {detail.assets.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">无资产</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[var(--color-border)]">
                    <tr>
                      <th className="pb-2 pr-4 font-medium text-[var(--color-muted-foreground)]">文件</th>
                      <th className="pb-2 pr-4 font-medium text-[var(--color-muted-foreground)]">大小</th>
                      <th className="pb-2 pr-4 font-medium text-[var(--color-muted-foreground)]">类型</th>
                      <th className="pb-2 font-medium text-[var(--color-muted-foreground)]">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.assets.map((a) => (
                      <tr key={a.id} className="border-b border-[var(--color-border)] last:border-0">
                        <td className="py-2 pr-4"><span className="font-mono text-xs text-[var(--color-foreground)]">{a.name}</span></td>
                        <td className="py-2 pr-4 text-[var(--color-muted-foreground)]">{formatBytes(a.size)}</td>
                        <td className="py-2 pr-4 text-[var(--color-muted-foreground)]">{a.content_type ?? '—'}</td>
                        <td className="py-2">
                          {a.github_asset_id === null ? (
                            <Button size="sm" variant="outline" onClick={() => setDeleteAssetTarget({ releaseId: detail.release.id, assetId: a.id, name: a.name })}>
                              删除
                            </Button>
                          ) : (
                            <span className="text-xs text-[var(--color-muted-foreground)]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={!!archiveTarget}
        title={archiveTarget?.status === 'ARCHIVED' ? '恢复 Release' : '归档 Release'}
        message={
          archiveTarget
            ? archiveTarget.status === 'ARCHIVED'
              ? `确定恢复 ${archiveTarget.tag} 吗?恢复后该版本将在前台重新可见。`
              : `确定归档 ${archiveTarget.tag} 吗?归档后该版本将不在前台展示。`
            : ''
        }
        confirmText={archiveTarget?.status === 'ARCHIVED' ? '恢复' : '归档'}
        loading={archiving}
        danger={archiveTarget?.status !== 'ARCHIVED'}
        onConfirm={() => void confirmArchive()}
        onCancel={() => setArchiveTarget(null)}
      />

      <ConfirmDialog
        open={!!deleteAssetTarget}
        title="删除资产"
        message={deleteAssetTarget ? `确定删除资产 ${deleteAssetTarget.name} 吗?将同时删除磁盘文件,此操作不可撤销。` : ''}
        confirmText="删除"
        loading={deletingAsset}
        danger
        onConfirm={() => void confirmDeleteAsset()}
        onCancel={() => setDeleteAssetTarget(null)}
      />
    </div>
  );
}

/** 流式上传资产（fetch 无上传进度，故用 XMLHttpRequest），返回 Promise。 */
function uploadAsset(releaseId: number, file: File, onProgress: (p: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/releases/${releaseId}`);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        let msg = `上传失败 (HTTP ${xhr.status})`;
        try {
          const b = JSON.parse(xhr.responseText) as { message?: string; error?: string };
          if (b?.message) msg = b.message;
          else if (b?.error) msg = b.error;
        } catch {
          // 忽略非 JSON 响应体。
        }
        reject(new Error(msg));
      }
    };
    xhr.onerror = () => reject(new Error('网络错误'));
    xhr.send(file);
  });
}
