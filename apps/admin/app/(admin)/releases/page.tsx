'use client';

import { ResourceSelect } from '@/components/ResourceSelect';
import { projectOptions } from '@/lib/use-site-directory';

import { useEffect, useRef, useState } from 'react';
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
import { ProjectLabels, useProjectFilters } from '../_components/ProjectClassification';
import type { ProjectSummary } from '@/lib/project-classification';
import { useDataTable } from '@/lib/use-data-table';
import { PageHeader } from '../_components/PageHeader';
import { SearchInput } from '../_components/SearchInput';
import {PublicationControls,PublicationRule} from './Publication'
import ReleaseSummaryEditor from '@/components/ReleaseSummaryEditor';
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
  issue_note:string|null;
  scheduled_at:string|null;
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
  release: { id: number; project_id: number; tag: string; name: string | null; body: string | null; status: string; scheduled_at:string|null;issue_note:string|null;upstream_missing:boolean;source: string };
  assets: AssetRow[];
}

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: '正常',
  PRERELEASE: '预发布',
  DRAFT: '待审 / 定时',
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
  const { data: projectsData } = useApi<{ projects: ProjectSummary[] }>(
    () => apiGet('/api/projects?view=options', { toast: false }),
    [],
  );
  const projects = projectsData?.projects ?? [];

  const [projectId, setProjectId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const byProject = new Map(projects.map((p) => [p.id, p]));
  const filters = useProjectFilters(projects, () => {
    setProjectId('');
    table.setPage(1);
  });
  const { data, loading, error: loadError, reload } = useApi<{ releases: ReleaseRow[] }>(() => {
    const params = new URLSearchParams();
    if (filters.groupName !== undefined) params.set('group_name', filters.groupName);
    if (filters.tagName !== undefined) params.set('project_tag', filters.tagName);
    if (projectId) params.set('project_id', projectId);
    if (statusFilter) params.set('status', statusFilter);
    const qs = params.toString();
    return apiGet(`/api/releases${qs ? `?${qs}` : ''}`, { toast: false });
  }, [projectId, statusFilter, filters.groupName, filters.tagName]);
  const releases = data?.releases ?? [];

  const table = useDataTable<ReleaseRow>({
    data: releases,
    pageSize: 15,
    searchText: (r) => {
      const p = byProject.get(r.project_id);
      return [r.tag, r.name, r.project_name, p?.key, p?.group_name, p?.tags.join(' ')].join(' ');
    },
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
  const [review,setReview]=useState(false)
  const [createForm, setCreateForm] = useState({ project_id: '', tag: '', name: '', body: '', prerelease: false });
  const [creating, setCreating] = useState(false);

  // 上传
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // 删除资产
  const [deleteAssetTarget, setDeleteAssetTarget] = useState<{ releaseId: number; assetId: number; name: string } | null>(null);
  const [deletingAsset, setDeletingAsset] = useState(false);

  const [focusAsset, setFocusAsset] = useState(0);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const id = Number(params.get('release'));
    if (id > 0) {
      setFocusAsset(Number(params.get('asset')));
      void viewDetail({ id });
    }
  }, []);
  async function viewDetail(r: { id: number }) {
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
      await apiPatch(`/api/releases/${archiveTarget.id}`, { status: nextStatus,expected:archiveTarget.status });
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
        prerelease: createForm.prerelease,review,
      });
      showToast('已创建手动版本', 'success');
      setCreateOpen(false);
      setReview(false);setCreateForm({ project_id: '', tag: '', name: '', body: '', prerelease: false });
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
    { key: 'project_name', header: '项目', sortable: true, render: (r) => <div>{r.project_name}<ProjectLabels project={byProject.get(r.project_id)} /></div> },
    { key: 'source', header: '来源', render: (r) => <Badge variant={sourceVariant(r.source)}>{SOURCE_LABEL[r.source] ?? r.source}</Badge> },
    { key: 'published_at', header: '发布时间', sortable: true, render: (r) => <span className="text-xs text-[var(--color-muted-foreground)]">{r.published_at ? new Date(r.published_at).toLocaleDateString('zh-CN') : '—'}</span> },
    { key: 'status', header: '状态', sortable: true, render: (r) => <div className="space-y-1"><Badge variant={statusVariant(r.status)}>{r.status==='DRAFT'?(r.scheduled_at?'定时发布':'待审核'):STATUS_LABEL[r.status] ?? r.status}</Badge>{r.scheduled_at&&<p className="text-xs">{new Date(r.scheduled_at).toLocaleString()}</p>}{r.issue_note&&<Badge variant="warning">有问题公告</Badge>}</div> },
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
        {filters.controls}
        <ResourceSelect kind="项目" placeholder="全部项目" value={projectId}
          onChange={(value) => { setProjectId(value); table.setPage(1); }}
          options={projectOptions(projects.filter(filters.matches))} />
        <Select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); table.setPage(1); }}
          options={[
            { value: '', label: '全部状态' },
            {value:'DRAFT',label:'待审 / 定时'},
            { value: 'ACTIVE', label: '正常' },
            { value: 'PRERELEASE', label: '预发布' },
            { value: 'ARCHIVED', label: '已归档' },
            { value: 'REMOVED', label: '已移除' },
          ]}
        />
        <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索版本 / 名称 / 项目" />
        {(filters.group || filters.tag || projectId || statusFilter || table.query) && (
          <Button size="sm" variant="ghost" onClick={() => {
            filters.setGroup(''); filters.setTag(''); setProjectId(''); setStatusFilter(''); table.setQuery('');
          }}>清空筛选</Button>
        )}
      </div>

      {projectId?<PublicationRule key={projectId} id={Number(projectId)}/>:<p className="mb-3 text-sm">选择项目后可设置新版本发布方式</p>}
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
          <ResourceSelect kind="项目" label="项目" placeholder="请选择项目"
            value={createForm.project_id} options={projectOptions(projects)}
            onChange={(value) => setCreateForm((f) => ({ ...f, project_id: value }))} />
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
          <label className="block text-sm"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> 先保存为待审版本，上传完成后再发布</label>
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
            <PublicationControls row={detail.release} key={detail.release.id+':'+detail.release.issue_note} refresh={async()=>{await refreshDetail(detail.release.id);await reload()}}/>
            <ReleaseSummaryEditor project={byProject.get(detail.release.project_id)} key={detail.release.id} releaseId={detail.release.id} releaseTag={detail.release.tag} />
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
                    {detail.assets.slice().sort((a, b) => Number(b.id === focusAsset) - Number(a.id === focusAsset)).map((a) => (
                      <tr key={a.id} style={a.id === focusAsset ? { background: 'var(--color-warning-soft)' } : undefined} className="border-b border-[var(--color-border)] last:border-0">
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
