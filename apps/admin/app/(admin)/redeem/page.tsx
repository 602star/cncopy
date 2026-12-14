'use client';

import CodeLookup from './CodeLookup';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, Button, Input, Select, Table, Pagination, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
import { useDataTable } from '@/lib/use-data-table';
import { SearchInput } from '../_components/SearchInput';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';
import { validateFields, req, int, positive, type FieldErrors, type Validator } from '@/lib/form-validation';
import { AlertIcon, CopyIcon, DownloadIcon } from '../_components/icons';

interface RedeemBatch {
  id: number;
  name: string;
  api_count: number; issued_count: number;
  quantity: number;
  sales_channel: string | null;
  note: string | null;
  created_at: string;
  used_count: number;
  enabled_count: number;
}

/** POST /api/redeem-batches 的返回值:明文码只在此返回一次,后续无法恢复。 */
interface GeneratedResult {
  batch_id: number;
  codes: string[];
  /** 生成时绑定的站点展示名(前端从下拉数据补全)。 */
  site_label: string;
}

interface Option {
  value: string;
  label: string;
}

/** scope_type → scope_id 字段的中文标签(用于必填校验提示)。 */
const SCOPE_ID_LABEL: Record<string, string> = {
  release: 'Release',
  asset: '资产',
  product: '项目',
};

/** 结果面板默认只渲染前 N 条,避免大批量(最多 5000)一次性渲染卡顿。 */
const CODE_PREVIEW = 200;

/** 复制文本到剪贴板,含非安全上下文回退(textarea + execCommand)。 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到下方回退。
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function RedeemPage() {
  const router = useRouter();
  const { data, loading, error: loadError, reload } = useApi<{ batches: RedeemBatch[] }>(
    () => apiGet('/api/redeem-batches', { toast: false }),
    [],
  );
  const batches = data?.batches ?? [];

  const [automatic, setAutomatic] = useState(false);
  const [expiry, setExpiry] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [generated, setGenerated] = useState<GeneratedResult | null>(null);
  const [showAllCodes, setShowAllCodes] = useState(false);
  const [copying, setCopying] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 下拉数据源:站点 / 项目 / Release / 资产(资产按所选 Release 级联加载)。
  const [sites, setSites] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [releases, setReleases] = useState<Option[]>([]);
  const [assets, setAssets] = useState<Option[]>([]);

  const [form, setForm] = useState({
    site_id: '',
    batch_name: '',
    code_prefix: '',
    code_count: '10',
    max_uses: '1',
    scope_type: 'site',
    scope_id: '',
    asset_release_id: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const table = useDataTable<RedeemBatch>({
    data: batches,
    pageSize: 15,
    searchText: (b) => `${b.name} ${b.sales_channel ?? ''}`,
    sortValue: (b, key) => {
      if (key === 'id') return b.id;
      if (key === 'name') return b.name;
      if (key === 'used_count') return b.used_count;
      if (key === 'created_at') return b.created_at ? new Date(b.created_at).getTime() : 0;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  });

  useEffect(() => {
    let active = true;
    async function loadOptions() {
      try {
        const [s, p, r] = await Promise.all([
          apiGet<{ sites: { id: number; domain: string; brand_name: string | null; name_zh: string | null }[] }>(
            '/api/sites',
            { toast: false },
          ),
          apiGet<{ projects: { id: number; name: string }[] }>('/api/projects', { toast: false }),
          apiGet<{ releases: { id: number; tag: string; name: string | null; project_name: string }[] }>(
            '/api/releases',
            { toast: false },
          ),
        ]);
        if (!active) return;
        setSites(
          s.sites.map((x) => ({
            value: String(x.id),
            label: `${x.domain}${x.brand_name ? ` · ${x.brand_name}` : x.name_zh ? ` · ${x.name_zh}` : ''}`,
          })),
        );
        setProjects(p.projects.map((x) => ({ value: String(x.id), label: x.name })));
        setReleases(
          r.releases.map((x) => ({ value: String(x.id), label: `${x.project_name} / ${x.tag}` })),
        );
      } catch {
        // 下拉加载失败静默,用户仍可手填回退(见下方 input 分支外的说明)。
      }
    }
    void loadOptions();
    return () => {
      active = false;
    };
  }, []);

  async function loadAssets(releaseId: string): Promise<void> {
    if (!releaseId) {
      setAssets([]);
      return;
    }
    try {
      const d = await apiGet<{ assets: { id: number; name: string }[] }>(`/api/releases/${releaseId}`, {
        toast: false,
      });
      setAssets(d.assets.map((a) => ({ value: String(a.id), label: a.name })));
    } catch {
      setAssets([]);
    }
  }

  function changeScopeType(scopeType: string) {
    setAssets([]);
    setForm((f) => ({ ...f, scope_type: scopeType, scope_id: '', asset_release_id: '' }));
  }

  function changeAssetRelease(releaseId: string) {
    setForm((f) => ({ ...f, asset_release_id: releaseId, scope_id: '' }));
    void loadAssets(releaseId);
  }

  async function createBatch(e: React.FormEvent) {
    e.preventDefault();
    const validators: Validator[] = [
      req('site_id', '站点'),
      req('batch_name', '批次名称'),
      req('code_count', '码数量'),
      int('code_count', '码数量'),
      positive('code_count', '码数量'),
      {
        field: 'code_count',
        label: '码数量',
        test: (v) => (!v || Number(v) <= 5000 ? null : '码数量最多 5000'),
      },
      int('max_uses', '每码可用次数'),
      positive('max_uses', '每码可用次数'),
    ];
    // scope_id 条件必填:site 可留空(整个站点),其余范围必须指定目标。
    if (form.scope_type === 'asset') validators.push(req('asset_release_id', '所属 Release'));
    if (form.scope_type !== 'site') {
      validators.push(req('scope_id', SCOPE_ID_LABEL[form.scope_type] ?? 'Scope 目标'));
    }

    const errs = validateFields({ ...form }, validators);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    try {
      // 明文码只在本次响应返回一次,必须就地保存到 state 展示给用户。
      setSubmitting(true);
      const result = await apiPost<Omit<GeneratedResult, 'site_label'>>('/api/redeem-batches', {
        auto_issue: automatic,
        expires_at: expiry ? new Date(expiry).toISOString() : null,
        name: form.batch_name,
        site_id: Number(form.site_id),
        quantity: Number(form.code_count),
        max_uses: Number(form.max_uses),
        scope_type: form.scope_type,
        scope_id: form.scope_id ? Number(form.scope_id) : null,
        code_prefix: form.code_prefix.trim() || null,
      });
      const siteLabel = sites.find((s) => s.value === form.site_id)?.label ?? `#${form.site_id}`;
      setGenerated(automatic ? null : { ...result, site_label: siteLabel });
      if (automatic) showToast('已生成自动发卡批次 #' + result.batch_id, 'success');
      setAutomatic(false);
      setExpiry('');
      setShowAllCodes(false);
      setShowForm(false);
      setForm({
        site_id: '',
        batch_name: '',
        code_prefix: '',
        code_count: '10',
        max_uses: '1',
        scope_type: 'site',
        scope_id: '',
        asset_release_id: '',
      });
      setErrors({});
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSubmitting(false);
    }
  }

  async function copyAll() {
    if (!generated) return;
    setCopying(true);
    const ok = await copyText(generated.codes.join('\n'));
    setCopying(false);
    showToast(ok ? `已复制 ${generated.codes.length} 个兑换码` : '复制失败，请手动选择复制', ok ? 'success' : 'error');
  }

  function downloadCsv() {
    if (!generated) return;
    const csv = `\uFEFFcode\n${generated.codes.map((c) => `"${c}"`).join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `redeem-batch-${generated.batch_id}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const visibleCodes = generated
    ? showAllCodes
      ? generated.codes
      : generated.codes.slice(0, CODE_PREVIEW)
    : [];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="兑换码管理"
        description="管理兑换码批次 — 点击批次名称查看 scope 详情"
        actions={
          <>
            <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索批次名称 / 渠道" />
            <Button onClick={() => setShowForm((v) => !v)}>
              {showForm ? '取消' : '新建批次'}
            </Button>
          </>
        }
      />

      <CodeLookup reload={reload} />
      {/* 生成结果:明文码只显示这一次 */}
      {generated && (
        <Card className="mb-6 border-l-2 border-l-[var(--color-success)]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--color-foreground)]">
                兑换码已生成 · 批次 #{generated.batch_id}
              </h2>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-[var(--color-warning-soft-foreground)]">
                <AlertIcon className="h-4 w-4 shrink-0" />
                明文码只显示这一次，关闭后无法恢复，请立即复制或下载保存。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => void copyAll()} loading={copying}>
                <CopyIcon className="h-4 w-4" />
                复制全部
              </Button>
              <Button variant="secondary" size="sm" onClick={downloadCsv}>
                <DownloadIcon className="h-4 w-4" />
                下载 CSV
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setGenerated(null)}>
                关闭
              </Button>
            </div>
          </div>
          <div className="mt-4 max-h-64 overflow-auto rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-background)] p-3">
            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {visibleCodes.map((c, i) => (
                <code key={`${c}-${i}`} className="font-data text-xs leading-6 text-[var(--color-foreground)]">
                  {c}
                </code>
              ))}
            </div>
          </div>
          {generated.codes.length > CODE_PREVIEW && !showAllCodes && (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAllCodes(true)}>
              展开全部 {generated.codes.length} 条
            </Button>
          )}
          <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
            共 {generated.codes.length} 个码 · 已写入站点 {generated.site_label}
          </p>
        </Card>
      )}

      {showForm && (
        <Card className="mb-6">
          <form onSubmit={createBatch} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="站点"
                value={form.site_id}
                error={errors.site_id}
                onChange={(e) => setForm({ ...form, site_id: e.target.value })}
                options={[{ value: '', label: '请选择站点' }, ...sites]}
              />
              <Input
                label="批次名称"
                value={form.batch_name}
                error={errors.batch_name}
                onChange={(e) => setForm({ ...form, batch_name: e.target.value })}
                required
                placeholder="2024 推广"
              />
              <Input
                label="码前缀（可选）"
                value={form.code_prefix}
                error={errors.code_prefix}
                onChange={(e) => setForm({ ...form, code_prefix: e.target.value })}
                placeholder="留空 = 纯随机码，如 VIP"
              />
              <Input
                label="码数量（最多 5000）"
                value={form.code_count}
                error={errors.code_count}
                onChange={(e) => setForm({ ...form, code_count: e.target.value })}
                required
                placeholder="10"
              />
              <Input
                label="每码可用次数"
                value={form.max_uses}
                error={errors.max_uses}
                onChange={(e) => setForm({ ...form, max_uses: e.target.value })}
                required
                placeholder="1"
              />
              <Select
                label="Scope 类型"
                value={form.scope_type}
                onChange={(e) => changeScopeType(e.target.value)}
                options={[
                  { value: 'site', label: '站点' },
                  { value: 'release', label: 'Release' },
                  { value: 'asset', label: '资产' },
                  { value: 'product', label: '产品（项目级，跨站点）' },
                ]}
              />
              {form.scope_type === 'site' && (
                <Select
                  label="站点范围（可选）"
                  value={form.scope_id}
                  onChange={(e) => setForm({ ...form, scope_id: e.target.value })}
                  options={[{ value: '', label: '不限（整个站点）' }, ...sites]}
                />
              )}
              {form.scope_type === 'release' && (
                <Select
                  label="Release"
                  value={form.scope_id}
                  error={errors.scope_id}
                  onChange={(e) => setForm({ ...form, scope_id: e.target.value })}
                  options={[{ value: '', label: '请选择 Release' }, ...releases]}
                />
              )}
              {form.scope_type === 'asset' && (
                <>
                  <Select
                    label="所属 Release"
                    value={form.asset_release_id}
                    error={errors.asset_release_id}
                    onChange={(e) => changeAssetRelease(e.target.value)}
                    options={[{ value: '', label: '请选择 Release' }, ...releases]}
                  />
                  <Select
                    label="资产"
                    value={form.scope_id}
                    error={errors.scope_id}
                    onChange={(e) => setForm({ ...form, scope_id: e.target.value })}
                    options={[{ value: '', label: '请选择资产' }, ...assets]}
                  />
                </>
              )}
              {form.scope_type === 'product' && (
                <Select
                  label="项目"
                  value={form.scope_id}
                  error={errors.scope_id}
                  onChange={(e) => setForm({ ...form, scope_id: e.target.value })}
                  options={[{ value: '', label: '请选择项目' }, ...projects]}
                />
              )}
            </div>
            <Input label="过期时间（可选，本地时间）" type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} />自动发卡 API 专用批次（不显示或导出明文）</label>
            <div className="space-y-2">
              <Button type="submit" loading={submitting} disabled={submitting}>
                {submitting
                  ? Number(form.code_count) >= 1000
                    ? '正在生成，请勿关闭页面…'
                    : '正在生成…'
                  : '生成兑换码'}
              </Button>
              {!automatic && Number(form.code_count) >= 1000 && (
                <p className="text-xs text-[var(--color-muted-foreground)]">
                  大批量生成时请耐心等待，完成后明文兑换码只会显示这一次。
                </p>
              )}
            </div>
          </form>
        </Card>
      )}

      <Card>
        {loading ? (
          <Table columns={batchColumns(router)} data={[]} loading />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => void reload()} />
        ) : batches.length === 0 ? (
          <p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无兑换码批次</p>
        ) : (
          <>
            <Table
              columns={batchColumns(router)}
              data={table.rows}
              rowKey={(b) => String(b.id)}
              sortKey={table.sortKey ?? undefined}
              sortDir={table.sortDir}
              onSort={table.onSort}
            />
            <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
          </>
        )}
      </Card>
    </div>
  );
}

function batchColumns(router: ReturnType<typeof useRouter>): Column<RedeemBatch>[] {
  return [
    { key: 'id', header: 'ID', sortable: true, render: (b) => <span className="text-[var(--color-muted-foreground)]">#{b.id}</span> },
    {
      key: 'name',
      header: '批次名称',
      sortable: true,
      render: (b) => (
        <button
          type="button"
          onClick={() => router.push(`/redeem/${b.id}`)}
          className="font-medium text-[var(--color-primary)] hover:underline"
        >
          {b.name}{b.api_count > 0 && <span className="ml-2 text-xs">API 已发 {b.issued_count}/{b.api_count}</span>}
        </button>
      ),
    },
    {
      key: 'used_count',
      header: '已用 / 总量',
      sortable: true,
      render: (b) => (
        <span className="font-data text-xs text-[var(--color-muted-foreground)]">
          {b.used_count}
          <span className="text-[var(--color-muted-foreground)]">/{b.quantity}</span>
        </span>
      ),
    },
    { key: 'sales_channel', header: '销售渠道', render: (b) => <span className="text-[var(--color-muted-foreground)]">{b.sales_channel ?? '—'}</span> },
    {
      key: 'created_at',
      header: '创建时间',
      sortable: true,
      render: (b) => (
        <span className="text-xs text-[var(--color-muted-foreground)]">
          {b.created_at ? new Date(b.created_at).toLocaleString('zh-CN') : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      render: (b) => (
        <Button onClick={() => router.push(`/redeem/${b.id}`)} className="text-xs">
          Scope 详情
        </Button>
      ),
    },
  ];
}
