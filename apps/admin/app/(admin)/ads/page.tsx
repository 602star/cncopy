'use client';

import { useEffect, useState } from 'react';
import {
  Card,
  Badge,
  Button,
  Input,
  Table,
  Select,
  Modal,
  Pagination,
  ConfirmDialog,
  showToast,
  type Column,
} from '@cncopy/ui';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api-client';
import { useDataTable } from '@/lib/use-data-table';
import { validateFields, req, int, type FieldErrors } from '@/lib/form-validation';

interface AdCampaign {
  id: number;
  name: string;
  type: string;
  target_url: string | null;
  creative: Record<string, unknown>;
  start_at: string | null;
  end_at: string | null;
  priority: number;
  weight: number;
  enabled: boolean;
}

interface AdPlacement {
  id: number;
  campaign_id: number;
  site_id: number;
  slot_key: string;
  page_rule: string | null;
  device_rule: string | null;
}

type CampaignForm = {
  name: string;
  target_url: string;
  image_url: string;
  alt: string;
  priority: string;
  weight: string;
  start_at: string;
  end_at: string;
};

type PlacementForm = {
  campaign_id: string;
  site_id: string;
  slot_key: string;
  page_rule: string;
  device_rule: string;
};

interface ProjectSite {
  id: number;
  domain: string;
  name_zh: string | null;
}

const SLOT_OPTIONS = [
  { value: 'HOME_AFTER_HERO', label: '首页 Hero 后' },
  { value: 'HOME_BEFORE_DOWNLOAD', label: '首页下载前' },
  { value: 'DOWNLOAD_TOP', label: '下载页顶部' },
  { value: 'DOWNLOAD_AFTER_CHANNELS', label: '下载渠道后' },
  { value: 'RELEASE_AFTER_INFO', label: '发布信息后' },
  { value: 'RELEASE_SIDEBAR', label: '发布侧栏' },
  { value: 'FOOTER_PROMO', label: '页脚推广' },
];

const SLOT_LABEL = Object.fromEntries(SLOT_OPTIONS.map((s) => [s.value, s.label]));

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const EMPTY_CAMPAIGN: CampaignForm = {
  name: '',
  target_url: '',
  image_url: '',
  alt: '',
  priority: '0',
  weight: '1',
  start_at: '',
  end_at: '',
};

const EMPTY_PLACEMENT: PlacementForm = {
  campaign_id: '',
  site_id: '',
  slot_key: 'FOOTER_PROMO',
  page_rule: '',
  device_rule: '',
};

export default function AdsPage() {
  const [tab, setTab] = useState<'campaigns' | 'placements'>('campaigns');
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [placements, setPlacements] = useState<AdPlacement[]>([]);
  const [loading, setLoading] = useState(true);

  const [campaignForm, setCampaignForm] = useState<CampaignForm>(EMPTY_CAMPAIGN);
  const [editingCampaign, setEditingCampaign] = useState<AdCampaign | null>(null);
  const [campaignErrors, setCampaignErrors] = useState<FieldErrors>({});

  const [placementForm, setPlacementForm] = useState<PlacementForm>(EMPTY_PLACEMENT);
  const [editingPlacement, setEditingPlacement] = useState<AdPlacement | null>(null);
  const [placementErrors, setPlacementErrors] = useState<FieldErrors>({});

  const [deleteCampaign, setDeleteCampaign] = useState<AdCampaign | null>(null);
  const [deletePlacement, setDeletePlacement] = useState<AdPlacement | null>(null);
  const [busy, setBusy] = useState(false);

  const [showCampaignForm, setShowCampaignForm] = useState(false);
  const [showPlacementForm, setShowPlacementForm] = useState(false);
  const [sites, setSites] = useState<ProjectSite[]>([]);

  async function loadSites() {
    try {
      const data = await apiGet<{ sites: ProjectSite[] }>('/api/sites', { toast: false });
      setSites(data.sites ?? []);
    } catch {
      // 静默。
    }
  }

  useEffect(() => {
    void loadSites();
  }, []);

  async function loadCampaigns() {
    setLoading(true);
    try {
      const data = await apiGet<{ campaigns: AdCampaign[] }>('/api/ad-campaigns', { toast: false });
      setCampaigns(data.campaigns ?? []);
    } catch {
      // 静默。
    } finally {
      setLoading(false);
    }
  }

  async function loadPlacements() {
    setLoading(true);
    try {
      const data = await apiGet<{ placements: AdPlacement[] }>('/api/ad-placements', { toast: false });
      setPlacements(data.placements ?? []);
    } catch {
      // 静默。
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (tab === 'campaigns') void loadCampaigns();
    else void loadPlacements();
  }, [tab]);

  async function submitCampaign() {
    const errs = validateFields(campaignForm, [
      req('name', '活动名称'),
      req('target_url', '目标 URL'),
      int('priority', '优先级'),
      int('weight', '权重'),
    ]);
    setCampaignErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    try {
      const body = {
        name: campaignForm.name,
        target_url: campaignForm.target_url || null,
        creative: {
          image_url: campaignForm.image_url || '',
          alt: campaignForm.alt || campaignForm.name,
        },
        priority: Number(campaignForm.priority) || 0,
        weight: Number(campaignForm.weight) || 1,
        start_at: fromLocalInput(campaignForm.start_at),
        end_at: fromLocalInput(campaignForm.end_at),
      };
      if (editingCampaign) {
        await apiPatch(`/api/ad-campaigns/${editingCampaign.id}`, body);
        showToast('活动已更新', 'success');
      } else {
        await apiPost('/api/ad-campaigns', body);
        showToast('活动已创建', 'success');
      }
      setShowCampaignForm(false);
      setEditingCampaign(null);
      setCampaignForm(EMPTY_CAMPAIGN);
      setCampaignErrors({});
      void loadCampaigns();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function submitPlacement() {
    const errs = validateFields(placementForm, [
      req('campaign_id', '活动'),
      req('site_id', '站点'),
      req('slot_key', '广告位'),
    ]);
    setPlacementErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    try {
      const body = {
        campaign_id: Number(placementForm.campaign_id),
        site_id: Number(placementForm.site_id),
        slot_key: placementForm.slot_key,
        page_rule: placementForm.page_rule || null,
        device_rule: placementForm.device_rule || null,
      };
      if (editingPlacement) {
        await apiPatch(`/api/ad-placements/${editingPlacement.id}`, body);
        showToast('投放已更新', 'success');
      } else {
        await apiPost('/api/ad-placements', body);
        showToast('投放已创建', 'success');
      }
      setShowPlacementForm(false);
      setEditingPlacement(null);
      setPlacementForm(EMPTY_PLACEMENT);
      setPlacementErrors({});
      void loadPlacements();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function toggleCampaign(c: AdCampaign) {
    setBusy(true);
    try {
      await apiPatch(`/api/ad-campaigns/${c.id}`, { enabled: !c.enabled });
      showToast(c.enabled ? '已下线' : '已上线', 'success');
      void loadCampaigns();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteCampaign() {
    if (!deleteCampaign) return;
    setBusy(true);
    try {
      await apiDelete(`/api/ad-campaigns/${deleteCampaign.id}`);
      showToast('活动已删除', 'success');
      setDeleteCampaign(null);
      void loadCampaigns();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeletePlacement() {
    if (!deletePlacement) return;
    setBusy(true);
    try {
      await apiDelete(`/api/ad-placements/${deletePlacement.id}`);
      showToast('投放已删除', 'success');
      setDeletePlacement(null);
      void loadPlacements();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  function openEditCampaign(c: AdCampaign) {
    setEditingCampaign(c);
    const cr = (c.creative ?? {}) as Record<string, unknown>;
    setCampaignForm({
      name: c.name,
      target_url: c.target_url ?? '',
      image_url: typeof cr.image_url === 'string' ? cr.image_url : '',
      alt: typeof cr.alt === 'string' ? cr.alt : '',
      priority: String(c.priority ?? 0),
      weight: String(c.weight ?? 1),
      start_at: toLocalInput(c.start_at),
      end_at: toLocalInput(c.end_at),
    });
    setCampaignErrors({});
    setShowCampaignForm(true);
  }

  function openEditPlacement(p: AdPlacement) {
    setEditingPlacement(p);
    setPlacementForm({
      campaign_id: String(p.campaign_id),
      site_id: String(p.site_id),
      slot_key: p.slot_key,
      page_rule: p.page_rule ?? '',
      device_rule: p.device_rule ?? '',
    });
    setPlacementErrors({});
    setShowPlacementForm(true);
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">广告管理</h1>
          <p className="mt-1 text-sm text-gray-500">管理广告活动与广告位投放</p>
        </div>
        <Button onClick={() => {
          setEditingCampaign(null);
          setCampaignForm(EMPTY_CAMPAIGN);
          setCampaignErrors({});
          setShowCampaignForm(true);
        }}>新建活动</Button>
      </div>

      {/* Tabs */}
      <div className="mb-4 flex gap-1 rounded-lg bg-gray-100 p-1">
        <button onClick={() => setTab('campaigns')} className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${tab === 'campaigns' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>广告活动</button>
        <button onClick={() => setTab('placements')} className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${tab === 'placements' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>广告位投放</button>
      </div>

      {tab === 'campaigns' ? (
        <CampaignsView
          campaigns={campaigns}
          loading={loading}
          onEdit={openEditCampaign}
          onToggle={(c) => void toggleCampaign(c)}
          onDelete={setDeleteCampaign}
        />
      ) : (
        <PlacementsView
          placements={placements}
          loading={loading}
          onEdit={openEditPlacement}
          onDelete={setDeletePlacement}
          onCreate={() => {
            setEditingPlacement(null);
            setPlacementForm(EMPTY_PLACEMENT);
            setPlacementErrors({});
            setShowPlacementForm(true);
          }}
        />
      )}

      {/* Campaign Form Modal */}
      <Modal open={showCampaignForm} onClose={() => setShowCampaignForm(false)} title={editingCampaign ? `编辑活动 — ${editingCampaign.name}` : '新建广告活动'} footer={<><Button variant="ghost" onClick={() => setShowCampaignForm(false)}>取消</Button><Button loading={busy} onClick={() => void submitCampaign()}>{editingCampaign ? '保存' : '创建'}</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="活动名称" value={campaignForm.name} error={campaignErrors.name} onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} />
          <Input label="目标 URL" value={campaignForm.target_url} error={campaignErrors.target_url} onChange={(e) => setCampaignForm({ ...campaignForm, target_url: e.target.value })} placeholder="https://…" />
          <Input label="创意图片 URL" value={campaignForm.image_url} onChange={(e) => setCampaignForm({ ...campaignForm, image_url: e.target.value })} placeholder="https://…/banner.png" />
          <Input label="替代文字" value={campaignForm.alt} onChange={(e) => setCampaignForm({ ...campaignForm, alt: e.target.value })} />
          <Input label="优先级" value={campaignForm.priority} error={campaignErrors.priority} onChange={(e) => setCampaignForm({ ...campaignForm, priority: e.target.value })} />
          <Input label="权重" value={campaignForm.weight} error={campaignErrors.weight} onChange={(e) => setCampaignForm({ ...campaignForm, weight: e.target.value })} />
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-600">开始时间</label>
            <input type="datetime-local" value={campaignForm.start_at} onChange={(e) => setCampaignForm({ ...campaignForm, start_at: e.target.value })} className="w-full rounded border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-600">结束时间</label>
            <input type="datetime-local" value={campaignForm.end_at} onChange={(e) => setCampaignForm({ ...campaignForm, end_at: e.target.value })} className="w-full rounded border border-gray-300 px-3 py-2 text-sm" />
          </div>
        </div>
        {campaignForm.image_url && (
          <div className="mt-4 rounded-lg border border-gray-200 p-3">
            <p className="mb-2 text-xs font-medium text-gray-500">创意预览</p>
            <img src={campaignForm.image_url} alt={campaignForm.alt || 'preview'} className="max-h-24 rounded object-contain" />
          </div>
        )}
      </Modal>

      {/* Placement Form Modal */}
      <Modal open={showPlacementForm} onClose={() => setShowPlacementForm(false)} title={editingPlacement ? '编辑投放' : '新建广告位投放'} footer={<><Button variant="ghost" onClick={() => setShowPlacementForm(false)}>取消</Button><Button loading={busy} onClick={() => void submitPlacement()}>{editingPlacement ? '保存' : '创建'}</Button></>}>
        <PlacementFormFields
          form={placementForm}
          setForm={setPlacementForm}
          errors={placementErrors}
          campaigns={campaigns}
          sites={sites}
        />
      </Modal>

      <ConfirmDialog open={!!deleteCampaign} title="删除活动" message={deleteCampaign ? `确定删除活动「${deleteCampaign.name}」吗?` : ''} confirmText="删除" loading={busy} onConfirm={() => void confirmDeleteCampaign()} onCancel={() => setDeleteCampaign(null)} />
      <ConfirmDialog open={!!deletePlacement} title="删除投放" message={deletePlacement ? `确定删除该广告位投放吗?` : ''} confirmText="删除" loading={busy} onConfirm={() => void confirmDeletePlacement()} onCancel={() => setDeletePlacement(null)} />
    </div>
  );
}

// ---- 子组件 ----

function CampaignsView({ campaigns, loading, onEdit, onToggle, onDelete }: {
  campaigns: AdCampaign[];
  loading: boolean;
  onEdit: (c: AdCampaign) => void;
  onToggle: (c: AdCampaign) => void;
  onDelete: (c: AdCampaign) => void;
}) {
  const table = useDataTable<AdCampaign>({
    data: campaigns,
    pageSize: 10,
    searchText: (c) => c.name,
    sortValue: (c, key) => {
      if (key === 'id') return c.id;
      if (key === 'name') return c.name;
      if (key === 'priority') return c.priority;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  });

  const columns: Column<AdCampaign>[] = [
    { key: 'id', header: 'ID', sortable: true, render: (c) => <span className="text-gray-500">#{c.id}</span> },
    { key: 'name', header: '名称', sortable: true, render: (c) => <span className="font-medium text-gray-900">{c.name}</span> },
    { key: 'priority', header: '优先级', sortable: true, render: (c) => <span className="text-gray-600">{c.priority}</span> },
    { key: 'schedule', header: '排期', render: (c) => <span className="text-xs text-gray-500">{c.start_at ? new Date(c.start_at).toLocaleDateString('zh-CN') : '—'} ~ {c.end_at ? new Date(c.end_at).toLocaleDateString('zh-CN') : '—'}</span> },
    { key: 'enabled', header: '状态', render: (c) => <Badge variant={c.enabled ? 'success' : 'default'}>{c.enabled ? '上线' : '下线'}</Badge> },
    {
      key: 'actions',
      header: '操作',
      render: (c) => (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => onEdit(c)}>编辑</Button>
          <Button size="sm" variant="outline" onClick={() => onToggle(c)}>{c.enabled ? '下线' : '上线'}</Button>
          <Button size="sm" variant="ghost" onClick={() => onDelete(c)}>删除</Button>
        </div>
      ),
    },
  ];

  return (
    <Card>
      <div className="mb-3">
        <input value={table.query} onChange={(e) => table.setQuery(e.target.value)} placeholder="搜索活动名称" className="w-56 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500" />
      </div>
      {loading ? (
        <p className="py-8 text-center text-gray-500">加载中…</p>
      ) : campaigns.length === 0 ? (
        <p className="py-8 text-center text-gray-500">暂无广告活动</p>
      ) : (
        <>
          <Table columns={columns} data={table.rows} rowKey={(c) => String(c.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      )}
    </Card>
  );
}

function PlacementsView({ placements, loading, onEdit, onDelete, onCreate }: {
  placements: AdPlacement[];
  loading: boolean;
  onEdit: (p: AdPlacement) => void;
  onDelete: (p: AdPlacement) => void;
  onCreate: () => void;
}) {
  const table = useDataTable<AdPlacement>({
    data: placements,
    pageSize: 10,
    searchText: (p) => `${p.slot_key}`,
    sortValue: (p, key) => {
      if (key === 'id') return p.id;
      if (key === 'slot_key') return p.slot_key;
      return null;
    },
    initialSort: { key: 'id', dir: 'asc' },
  });

  const columns: Column<AdPlacement>[] = [
    { key: 'id', header: 'ID', sortable: true, render: (p) => <span className="text-gray-500">#{p.id}</span> },
    { key: 'slot_key', header: '广告位', sortable: true, render: (p) => <span className="text-gray-700">{SLOT_LABEL[p.slot_key] ?? p.slot_key}</span> },
    { key: 'campaign_id', header: '活动', render: (p) => <span className="text-gray-600">#{p.campaign_id}</span> },
    { key: 'site_id', header: '站点', render: (p) => <span className="text-gray-600">#{p.site_id}</span> },
    { key: 'rules', header: '规则', render: (p) => <span className="text-xs text-gray-500">{[p.page_rule, p.device_rule].filter(Boolean).join(' · ') || '—'}</span> },
    {
      key: 'actions',
      header: '操作',
      render: (p) => (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => onEdit(p)}>编辑</Button>
          <Button size="sm" variant="ghost" onClick={() => onDelete(p)}>删除</Button>
        </div>
      ),
    },
  ];

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <input value={table.query} onChange={(e) => table.setQuery(e.target.value)} placeholder="搜索广告位" className="w-56 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500" />
        <Button size="sm" variant="secondary" onClick={onCreate}>新建投放</Button>
      </div>
      {loading ? (
        <p className="py-8 text-center text-gray-500">加载中…</p>
      ) : placements.length === 0 ? (
        <p className="py-8 text-center text-gray-500">暂无广告位投放</p>
      ) : (
        <>
          <Table columns={columns} data={table.rows} rowKey={(p) => String(p.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      )}
    </Card>
  );
}

function PlacementFormFields({ form, setForm, errors, campaigns, sites }: {
  form: PlacementForm;
  setForm: (f: PlacementForm) => void;
  errors: FieldErrors;
  campaigns: AdCampaign[];
  sites: ProjectSite[];
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select label="广告活动" value={form.campaign_id} error={errors.campaign_id} onChange={(e) => setForm({ ...form, campaign_id: e.target.value })} options={[{ value: '', label: '选择活动' }, ...campaigns.map((c) => ({ value: String(c.id), label: `${c.name} (#${c.id})` }))]} />
      <Select label="站点" value={form.site_id} error={errors.site_id} onChange={(e) => setForm({ ...form, site_id: e.target.value })} options={[{ value: '', label: '选择站点' }, ...sites.map((s) => ({ value: String(s.id), label: `${s.name_zh ?? s.domain} (#${s.id})` }))]} />
      <Select label="广告位" value={form.slot_key} error={errors.slot_key} onChange={(e) => setForm({ ...form, slot_key: e.target.value })} options={SLOT_OPTIONS} />
      <Input label="页面规则 (可选)" value={form.page_rule} onChange={(e) => setForm({ ...form, page_rule: e.target.value })} placeholder="如 /download" />
      <Input label="设备规则 (可选)" value={form.device_rule} onChange={(e) => setForm({ ...form, device_rule: e.target.value })} placeholder="如 desktop" />
    </div>
  );
}
