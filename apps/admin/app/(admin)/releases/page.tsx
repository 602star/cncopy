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
  awaiting_assets:boolean;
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
  release: { id: number; project_id: number; tag: string; name: string | null; body: string | null; status: string; awaiting_assets: boolean; scheduled_at:string|null;issue_note:string|null;upstream_missing:boolean;source: string };
  assets: AssetRow[];
  issues: {kind:string; detail:string}[];
}

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: '已公开',
  PRERELEASE: '预发布',
  DRAFT: '待审 / 定时 / 待补包',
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
  const [page,setPage]=useState(1);
  const [query,search]=useState('');
  const [sortKey,sort]=useState('published_at');
  const [sortDir,direction]=useState<'asc'|'desc'>('desc');
  const filters = useProjectFilters(projects, () => {
    setProjectId('');
    setPage(1);
  });
  const { data, loading, error: loadError, reload } = useApi<{ releases: ReleaseRow[]; total:number }>(() => {
    const params = new URLSearchParams({page:String(page),limit:'15',q:query,sort:sortKey,direction:sortDir});
    if (filters.groupName !== undefined) params.set('group_name', filters.groupName);
    if (filters.tagName !== undefined) params.set('project_tag', filters.tagName);
    if (projectId) params.set('project_id', projectId);
    if (statusFilter) params.set('status', statusFilter);
    const qs = params.toString();
    return apiGet(`/api/releases${qs ? `?${qs}` : ''}`, { toast: false });
  }, [projectId,statusFilter,filters.groupName,filters.tagName,page,query,sortKey,sortDir]);
  const releases = data?.releases ?? [];

  const table={page,setPage,query,setQuery:(q:string)=>{search(q);setPage(1)},sortKey,sortDir,rows:releases,total:data?.total??0,pageSize:15,onSort:(k:string)=>{direction(k===sortKey&&sortDir==='asc'?'desc':'asc');sort(k);setPage(1)}};

  const [detail, setDetail] = useState<ReleaseDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<ReleaseRow | null>(null);
  const [archiving, setArchiving] = useState(false);

  // 新建版本
  const [createOpen, setCreateOpen] = useState(false);
  const [review,setReview]=useState(true)
  const [uploads, setUploads] = useState<string[]>([]);
  const [position, setPosition] = useState('');
  const {data: affected} = useApi<{sites: {domain: string; project_id: number; status: string}[]}>(
    () => detail ? apiGet('/api/sites?project_id=' + detail.release.project_id) : Promise.resolve({sites: []}),
    [detail?.release.project_id],
  );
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
    if(params.get('project_id'))setProjectId(params.get('project_id')!);
    const id = Number(params.get('release'));
    if (id > 0) {
      setFocusAsset(Number(params.get('asset')));
      void viewDetail({ id });
    }
  }, []);
  async function viewDetail(r: { id: number }) {
    setUploads([]);
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await apiGet<ReleaseDetail>(`/api/releases/${r.id}`, { toast: false }));
    } catch {
      showToast('无法打开版本，请刷新发布列表后重试', 'error');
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
      const created = await apiPost<{id: number}>('/api/releases', {
        project_id: Number(createForm.project_id),
        tag: createForm.tag.trim(),
        name: createForm.name.trim() || null,
        body: createForm.body.trim() || null,
        prerelease: createForm.prerelease,review,
      });
      showToast('已创建手动版本', 'success');
      setCreateOpen(false);
      void viewDetail(created);
      setReview(true);setCreateForm({ project_id: '', tag: '', name: '', body: '', prerelease: false });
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
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length || !detail || uploading) return;
    setUploading(true);
    setUploads([]);
    try {
      for (const [i, file] of files.entries()) {
        setPosition((i + 1) + '/' + files.length);
        setUploadProgress(0);
        let outcome: string;
        try {
          const old = detail.assets.find(a => a.name === file.name);
          // 大包大小已变化时直接在本地确认，不先传一遍才询问是否覆盖。
          if (old && old.size !== file.size) {
            outcome = confirmReplacement(file, old.size, old.digest)
              ? await uploadAsset(detail.release.id, file, setUploadProgress, old.id + ':' + old.digest)
              : '已跳过，保留原文件';
          } else {
            outcome = await uploadAsset(detail.release.id, file, setUploadProgress);
          }
        } catch (error) {
          outcome = '失败 · ' + (error instanceof Error ? error.message : '请重试');
        }
        setUploads(previous => [...previous, file.name + ' · ' + outcome]);
      }
      await refreshDetail(detail.release.id);
    } catch {
      showToast('未能刷新文件列表，请重新打开详情核对', 'error');
    } finally {
      setUploading(false);
      void reload();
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
    { key: 'status', header: '状态', sortable: true, render: (r) => <div className="space-y-1"><Badge variant={statusVariant(r.status)}>{r.status==='DRAFT'?(r.awaiting_assets?'待补包':r.scheduled_at?'定时发布':'待审核'):STATUS_LABEL[r.status] ?? r.status}</Badge>{!r.asset_count && ['ACTIVE','PRERELEASE'].includes(r.status) && <Badge variant="warning">缺少安装包</Badge>}{r.scheduled_at&&<p className="text-xs">{new Date(r.scheduled_at).toLocaleString()}</p>}{r.issue_note&&<Badge variant="warning">有问题公告</Badge>}</div> },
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
        actions={<Button onClick={() => {
          setCreateForm(f => ({ ...f, project_id: projectId || f.project_id }));
          setCreateOpen(true);
        }}>新建版本</Button>}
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
            {value:'DRAFT',label:'待审 / 定时 / 待补包'},
            { value: 'ACTIVE', label: '已公开' },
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
          <p className="text-xs">{review ? '创建后可一次选择多个文件，核对齐全后手动发布。' : '沿用项目策略。自动发布时，首个满足平台要求的文件上传完成后即可公开。'}</p>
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
      <Modal open={!!detail || detailLoading} onClose={() => { if (!uploading) setDetail(null); }} title={`Release 详情 — ${detail?.release.tag ?? ''}`} size="xl">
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
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => void onFileChosen(e)} />
                    <Button size="sm" loading={uploading} onClick={pickFile}>
                      {uploading ? `上传中 ${position} · ${uploadProgress}%` : '上传文件'}
                    </Button>
                  </>
                )}
              </div>
            </div>
            {detail.release.source === 'MANUAL' && (
              <div className="mb-3 space-y-1 break-words text-sm">
                <p>{detail.release.awaiting_assets ? '补齐必需安装包后自动公开'
                  : detail.release.status === 'DRAFT' ? detail.release.scheduled_at ? '按计划发布' : '待审核，上传不会自动公开'
                  : ['ACTIVE', 'PRERELEASE'].includes(detail.release.status) ? '已公开，新增和替换的文件立即生效' : '当前版本未公开'}
                  {' · 已有 '}{detail.assets.length} 个文件 · 支持多选上传</p>
                <p>项目下启用的站点 · {affected?.sites.filter(s => s.project_id === detail.release.project_id && s.status === 'ACTIVE').map(s => s.domain).join('、') || '暂无'}</p>
                <ul aria-live="polite" className="max-h-32 overflow-auto text-xs">{uploads.map((item, i) => <li key={i}>{item}</li>)}</ul>
                {!uploading && uploads.length > 0 && (
                  <div role="status" className="break-words text-xs">
                    {detail.issues.length ? '项目仍有下载待办 · ' + detail.issues.map(i=>i.detail).join('；') : '当前项目无未解决的下载待办'}
                    {' · '}<a className="underline" href="/fleet">返回运营待办</a>
                  </div>
                )}
                {!uploading && ['ACTIVE','PRERELEASE'].includes(detail.release.status) &&
                  <a className="underline" href={'/pan?project_id=' + detail.release.project_id}>核对网盘文件与版本 →</a>}
              </div>
            )}
            {!detail.assets.length && ['ACTIVE','PRERELEASE'].includes(detail.release.status) && (
              <p role="status" className="mb-3 text-sm">缺少安装包 · {detail.release.source === 'MANUAL' ? '请上传对应平台的文件，系统会自动复查下载渠道。' : <a className="underline" href={'/sync?project_id='+detail.release.project_id}>前往同步检查上游文件 →</a>}</p>
            )}
            <fieldset disabled={uploading}>
            <PublicationControls row={detail.release} key={detail.release.id+':'+detail.release.issue_note} refresh={async()=>{await refreshDetail(detail.release.id);await reload()}}/>
            </fieldset>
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
                            <Button size="sm" variant="outline" disabled={uploading} onClick={() => setDeleteAssetTarget({ releaseId: detail.release.id, assetId: a.id, name: a.name })}>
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

function confirmReplacement(file: File, size: number, previous: string | null, incoming?: string) {
  return window.confirm([
    file.name + ' 与已有文件同名，是否替换？',
    '原文件 ' + formatBytes(size) + ' · SHA-256 ' + (previous?.slice(0, 16) ?? '未知'),
    '新文件 ' + formatBytes(file.size) + (incoming ? ' · SHA-256 ' + incoming.slice(0, 16) : ''),
    '替换后保留原文件码，已签发的链接将指向新内容。网盘需要重新核对。',
    '取消可保留原文件，改名后再上传。',
  ].join('\n'));
}

/** 流式上传资产（fetch 无上传进度，故用 XMLHttpRequest），返回 Promise。 */
function uploadAsset(releaseId: number, file: File, onProgress: (p: number) => void, expected?: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/releases/${releaseId}`);
    xhr.responseType = 'json';
    if (expected) xhr.setRequestHeader('X-Replace-Asset', expected);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const result = xhr.response;
        resolve(result?.reused ? '内容相同，已复用' : result?.replaced ? '已替换' : '上传成功');
      } else {
        let msg = `上传失败 (HTTP ${xhr.status})`;
        try {
          const b = xhr.response;
          if (b?.error === 'asset_exists' && b.details && !expected) {
            const { size, previous, incoming, expected: token } = b.details;
            const approved = confirmReplacement(file, size, previous, incoming);
            if (!approved) return resolve('已跳过，保留原文件');
            return resolve(uploadAsset(releaseId, file, onProgress, token));
          }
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
