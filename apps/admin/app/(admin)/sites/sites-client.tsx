'use client';

import { useState } from 'react';
import { Badge, Button, ConfirmDialog, EmptyState, Input, Modal, Pagination, Table, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPatch, apiPost, useApi, messageForError } from '@/lib/api-client';
import { ProjectLabels, useProjectTable } from '../_components/ProjectClassification';
import { DemoSiteCard } from '../_components/DemoSiteCard';
import { SearchInput } from '../_components/SearchInput';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';
import { validateFields, req, type FieldErrors } from '@/lib/form-validation';
import { DEFAULT_THEME, type SiteTheme } from '@cncopy/ui/theme';
import { GlobeIcon } from '../_components/icons';
import { SiteWizardModal } from './_components/SiteWizardModal';
import { ThemeEditorModal } from './_components/ThemeEditorModal';
import { SeoEditorModal } from './_components/SeoEditorModal';
import { HealthCheckModal } from './_components/HealthCheckModal';
import { ImportModal } from './_components/ImportModal';
import { EditSiteModal } from './_components/EditSiteModal';
import type { EditForm, HealthCheckResponse, ProjectOption, SeoForm, Site } from './_components/types';

export interface SitesInitialData {
  sites: Site[];
  projects: ProjectOption[];
  demoSite: { name: string } | null;
}

export function SitesClient({ initialData }: { initialData?: SitesInitialData | null } = {}) {
  const { data, loading, error: loadError, reload } = useApi<SitesInitialData>(
    () => apiGet('/api/sites?include=projects', { toast: false }),
    [],
    { initialData },
  );
  const sites = data?.sites ?? [];
  const projectsList = data?.projects ?? [];
  const byProject = new Map(projectsList.map((p) => [p.id, p]));
  const projectOf = (site: Site) => byProject.get(site.project_id);

  const [showWizard, setShowWizard] = useState(false);
  const [themeEditor, setThemeEditor] = useState<{ site: Site; theme: SiteTheme } | null>(null);
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState<Site | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [editErrors, setEditErrors] = useState<FieldErrors>({});
  const [disableTarget, setDisableTarget] = useState<Site | null>(null);
  const [toggling, setToggling] = useState(false);

  const [seoEditor, setSeoEditor] = useState<Site | null>(null);
  const [seoForm, setSeoForm] = useState<SeoForm | null>(null);

  const [healthTarget, setHealthTarget] = useState<Site | null>(null);
  const [healthResult, setHealthResult] = useState<HealthCheckResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);

  const [showImport, setShowImport] = useState(false);
  const [cloneSource, setCloneSource] = useState<Site | null>(null);
  const [cloneDomain, setCloneDomain] = useState('');
  const [cloneName, setCloneName] = useState('');
  const [cloneSlug, setCloneSlug] = useState('');
  const [cloning, setCloning] = useState(false);

  async function submitClone() {
    if (!cloneSource || !cloneDomain.trim()) {
      showToast('请输入新站点域名', 'error');
      return;
    }
    setCloning(true);
    try {
      const res = await apiPost<{ site: { domain: string }; clonedPlacements: number }>(
        `/api/sites/${cloneSource.id}/clone`,
        {
          domain: cloneDomain.trim(),
          name_zh: cloneName.trim() || undefined,
          slug: cloneSlug.trim() || undefined,
        },
      );
      showToast(`已克隆创建 ${res.site.domain}（含 ${res.clonedPlacements} 条广告位配置）`, 'success');
      setCloneSource(null);
      setCloneDomain('');
      setCloneName('');
      setCloneSlug('');
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理
    } finally {
      setCloning(false);
    }
  }

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);

  const table = useProjectTable<Site>({
    data: sites,
    pageSize: 10,
    searchText: (s) => `${s.domain} ${s.name_zh ?? ''} ${s.slug ?? ''}`,
    sortValue: (s, key) => {
      if (key === 'id') return s.id;
      if (key === 'domain') return s.domain;
      if (key === 'name_zh') return s.name_zh ?? '';
      if (key === 'status') return s.status;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  }, projectOf, () => setSelected(new Set()));

  async function saveTheme() {
    if (!themeEditor) return;
    setSaving(true);
    try {
      await apiPatch(`/api/sites/${themeEditor.site.id}`, { theme_json: themeEditor.theme });
      showToast('主题已保存', 'success');
      setThemeEditor(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  function startEdit(s: Site) {
    setEditing(s);
    const localTime = (iso?: string | null) => {
      if (!iso) return '';
      const date = new Date(iso);
      return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };
    setEditForm({
      message: s.announcement?.text ?? '',
      link: s.announcement?.url ?? '',
      start: localTime(s.announcement?.start),
      end: localTime(s.announcement?.end),
      domain: s.domain,
      www_domain: s.www_domain ?? '',
      download_domain: s.download_domain ?? '',
      name_zh: s.name_zh ?? '',
      brand_name: s.brand_name ?? '',
      locale: s.locale ?? 'zh-CN',
      logo_url: s.logo_url ?? '',
    });
    setEditErrors({});
  }

  async function saveEdit() {
    if (!editing || !editForm) return;
    const errs = validateFields({ domain: editForm.domain }, [req('domain', '域名')]);
    if (editForm.message.trim()) {
      if (editForm.start && editForm.end && editForm.start >= editForm.end) errs.end = '结束时间须晚于开始时间';
      if (editForm.link.trim() && !/^https?:\/\//i.test(editForm.link.trim())) errs.link = '请输入完整的 HTTP 或 HTTPS 链接';
    }
    setEditErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      await apiPatch(`/api/sites/${editing.id}`, {
        domain: editForm.domain,
        www_domain: editForm.www_domain || null,
        download_domain: editForm.download_domain || null,
        name_zh: editForm.name_zh || null,
        brand_name: editForm.brand_name || null,
        locale: editForm.locale,
        announcement: editForm.message.trim() ? {
          text: editForm.message.trim(), url: editForm.link.trim() || null,
          start: editForm.start ? new Date(editForm.start).toISOString() : null,
          end: editForm.end ? new Date(editForm.end).toISOString() : null,
        } : null,
        logo_url: editForm.logo_url || null,
      });
      showToast('站点已更新', 'success');
      setEditing(null);
      setEditForm(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus() {
    if (!disableTarget) return;
    setToggling(true);
    try {
      const next = disableTarget.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      await apiPatch(`/api/sites/${disableTarget.id}`, { status: next });
      showToast(next === 'ACTIVE' ? '站点已启用' : '站点已停用', 'success');
      setDisableTarget(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setToggling(false);
    }
  }

  function openSeoEditor(s: Site) {
    const seo = (s.seo_json ?? {}) as Record<string, unknown>;
    const analytics = (s.analytics_json ?? {}) as Record<string, unknown>;
    setSeoEditor(s);
    setSeoForm({
      allowGptBot: seo.allow_gptbot !== false,
      allowOaiSearchBot: seo.allow_oai_searchbot !== false,
      description: typeof seo.description === 'string' ? seo.description : '',
      umamiWebsiteId: typeof analytics.umami_website_id === 'string' ? analytics.umami_website_id : '',
      umamiScriptUrl: typeof analytics.umami_script_url === 'string' ? analytics.umami_script_url : '',
    });
  }

  async function saveSeo() {
    if (!seoEditor || !seoForm) return;
    setSaving(true);
    try {
      await apiPatch(`/api/sites/${seoEditor.id}`, {
        seo_json: {
          allow_gptbot: seoForm.allowGptBot,
          allow_oai_searchbot: seoForm.allowOaiSearchBot,
          description: seoForm.description,
        },
        analytics_json: {
          umami_website_id: seoForm.umamiWebsiteId,
          umami_script_url: seoForm.umamiScriptUrl,
        },
      });
      showToast('SEO/分析配置已保存', 'success');
      setSeoEditor(null);
      setSeoForm(null);
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  async function runHealthCheck(s: Site) {
    setHealthTarget(s);
    setHealthResult(null);
    setHealthLoading(true);
    try {
      const res = await apiGet<HealthCheckResponse>(`/api/sites/${s.id}/health`, { toast: false });
      setHealthResult(res);
    } catch (e) {
      showToast(messageForError(e, '健康检查失败'), 'error');
    } finally {
      setHealthLoading(false);
    }
  }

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
      const pageIds = table.rows.map((s) => s.id);
      const allSelected = pageIds.length > 0 && pageIds.every((id) => prev.has(id));
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function applyBulkStatus(status: 'ACTIVE' | 'DISABLED') {
    if (selected.size === 0) return;
    setBulkLoading(true);
    try {
      await apiPost('/api/sites/batch-status', { ids: Array.from(selected), status });
      showToast(`已${status === 'ACTIVE' ? '启用' : '停用'} ${selected.size} 个站点`, 'success');
      setSelected(new Set());
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setBulkLoading(false);
    }
  }

  async function downloadSite(s: Site) {
    try {
      const res = await fetch(`/api/sites/${s.id}/export`, { method: 'GET' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        let msg = '导出失败';
        try {
          const b = (await res.json()) as { message?: string; error?: string };
          msg = b.message ?? b.error ?? msg;
        } catch {
          // 忽略非 JSON 错误体。
        }
        showToast(msg, 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const cd = res.headers.get('content-disposition') ?? '';
      const m = /filename="?([^"]+)"?/.exec(cd);
      a.download = m?.[1] ?? `${s.domain}.site-bundle.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('站点定义包已导出', 'success');
    } catch (e) {
      showToast(messageForError(e, '导出失败'), 'error');
    }
  }

  const columns: Column<Site>[] = [
    {
      key: 'select',
      header: '',
      render: (s) => (
        <input
          type="checkbox"
          checked={selected.has(s.id)}
          onChange={() => toggleSelect(s.id)}
          aria-label={`选择站点 ${s.domain}`}
        />
      ),
    },
    { key: 'id', header: 'ID', sortable: true, render: (s) => <span className="text-[var(--color-muted-foreground)]">#{s.id}</span> },
    { key: 'domain', header: '域名 / 项目', sortable: true, render: (s) => (
      <div className="min-w-36">
        <span className="font-medium">{s.domain}</span>
        <div className="mt-1 text-xs text-[var(--color-muted-foreground)]">{projectOf(s)?.name ?? `#${s.project_id}`}</div>
        <ProjectLabels project={projectOf(s)} />
      </div>
    ) },
    { key: 'name_zh', header: '中文名', sortable: true, render: (s) => <span className="text-[var(--color-muted-foreground)]">{s.name_zh ?? '-'}</span> },
    { key: 'theme', header: '主题色', render: (s) => { const t = s.theme_json ?? DEFAULT_THEME; return <div className="flex items-center gap-1.5"><span className="inline-block h-4 w-4 rounded-full border border-[var(--color-border)]" style={{ backgroundColor: t.primary }} /><span className="text-xs text-[var(--color-muted-foreground)]">{t.primary}</span></div>; } },
    { key: 'status', header: '状态', sortable: true, render: (s) => <Badge variant={s.status === 'ACTIVE' ? 'success' : s.status === 'DRAFT' ? 'warning' : 'danger'}>{s.status}</Badge> },
    {
      key: 'actions',
      header: '操作',
      render: (s) => (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => startEdit(s)}>编辑</Button>
          <Button size="sm" variant="secondary" onClick={() => setThemeEditor({ site: s, theme: { ...DEFAULT_THEME, ...(s.theme_json ?? {}) } })}>主题</Button>
          <Button size="sm" variant="secondary" onClick={() => openSeoEditor(s)}>SEO</Button>
          <Button size="sm" variant="secondary" onClick={() => runHealthCheck(s)}>健康检查</Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCloneSource(s);
              setCloneDomain('');
              setCloneName(`${s.name_zh ?? s.domain}（新站）`);
              setCloneSlug('');
            }}
          >
            克隆
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void downloadSite(s)}>导出</Button>
          <Button size="sm" variant={s.status === 'ACTIVE' ? 'outline' : 'secondary'} onClick={() => setDisableTarget(s)}>
            {s.status === 'ACTIVE' ? '停用' : '启用'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="站点管理"
        description="管理项目下的站点与域名"
        actions={
          <>
            <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索域名、站点、项目或标签" />
            <Button variant="secondary" onClick={() => setShowImport(true)}>导入站点</Button>
            <Button onClick={() => setShowWizard(true)}>新建站点</Button>
          </>
        }
      />

      {!loading && !loadError && data?.demoSite && (
        <div className="mb-4"><DemoSiteCard name={data.demoSite.name} /></div>
      )}
      {loading ? (
        <Table columns={columns} data={[]} loading />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : sites.length === 0 ? (
        <EmptyState icon={<GlobeIcon className="h-5 w-5" />} title="暂无正式站点" description="点击「新建站点」创建第一个正式站点" />
      ) : (
        <>
          {table.filters}
          {selected.size > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-[var(--color-info-soft)] bg-[var(--color-info-soft)] px-3 py-2">
              <span className="text-sm font-medium text-[var(--color-primary)]">已选 {selected.size} 个站点</span>
              <Button size="sm" variant="secondary" onClick={toggleSelectPage}>
                {table.rows.length > 0 && table.rows.every((s) => selected.has(s.id)) ? '取消全选本页' : '全选本页'}
              </Button>
              <Button size="sm" onClick={() => void applyBulkStatus('ACTIVE')} loading={bulkLoading}>批量启用</Button>
              <Button size="sm" variant="danger" onClick={() => void applyBulkStatus('DISABLED')} loading={bulkLoading}>批量停用</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>清除</Button>
            </div>
          )}
          <Table columns={columns} data={table.rows} rowKey={(s) => String(s.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      )}

      <SiteWizardModal
        open={showWizard}
        projectsList={projectsList}
        onClose={() => setShowWizard(false)}
        onCreated={() => void reload()}
      />

      <Modal
        open={!!cloneSource}
        onClose={() => setCloneSource(null)}
        title={`一键克隆站点（源站：${cloneSource?.domain ?? ''}）`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCloneSource(null)}>取消</Button>
            <Button loading={cloning} onClick={() => void submitClone()}>确认克隆</Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-[var(--color-muted-foreground)]">
            将复制源站的主题色板、SEO 配置、Umami 配置与广告位结构，新站点默认以 DRAFT 状态创建。
          </p>
          <Input
            label="新站点主域名 *"
            value={cloneDomain}
            onChange={(e) => setCloneDomain(e.target.value)}
            placeholder="new-app.example.cn"
          />
          <Input
            label="中文名称"
            value={cloneName}
            onChange={(e) => setCloneName(e.target.value)}
            placeholder="新软件中文站"
          />
          <Input
            label="Slug（可选，默认按域名生成）"
            value={cloneSlug}
            onChange={(e) => setCloneSlug(e.target.value)}
            placeholder="new-app"
          />
        </div>
      </Modal>

      <ThemeEditorModal
        editor={themeEditor}
        saving={saving}
        onClose={() => setThemeEditor(null)}
        onChange={setThemeEditor}
        onSave={() => void saveTheme()}
      />

      <EditSiteModal
        site={editing}
        form={editForm}
        errors={editErrors}
        saving={saving}
        onClose={() => setEditing(null)}
        onChange={setEditForm}
        onSave={() => void saveEdit()}
      />

      <ConfirmDialog
        open={!!disableTarget}
        title={disableTarget?.status === 'ACTIVE' ? '停用站点' : '启用站点'}
        message={disableTarget ? `确定${disableTarget.status === 'ACTIVE' ? '停用' : '启用'}站点「${disableTarget.domain}」吗?` : ''}
        confirmText={disableTarget?.status === 'ACTIVE' ? '停用' : '启用'}
        loading={toggling}
        danger={disableTarget?.status === 'ACTIVE'}
        onConfirm={() => void toggleStatus()}
        onCancel={() => setDisableTarget(null)}
      />

      <SeoEditorModal
        site={seoEditor}
        form={seoForm}
        saving={saving}
        onClose={() => setSeoEditor(null)}
        onChange={setSeoForm}
        onSave={() => void saveSeo()}
      />

      <HealthCheckModal
        site={healthTarget}
        result={healthResult}
        loading={healthLoading}
        onClose={() => setHealthTarget(null)}
        onRerun={(s) => void runHealthCheck(s)}
      />

      <ImportModal
        open={showImport}
        onClose={() => setShowImport(false)}
        onImported={() => void reload()}
      />
    </div>
  );
}
