'use client';

import Performance from './Performance';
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
  Skeleton,
  showToast,
  type Column,
} from '@cncopy/ui';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api-client';
import { useDataTable } from '@/lib/use-data-table';
import { SegmentedControl } from '../_components/SegmentedControl';
import { SearchInput } from '../_components/SearchInput';
import { PageHeader } from '../_components/PageHeader';
import { validateFields, req, int, type FieldErrors } from '@/lib/form-validation';
import type { AdSlotFormat } from '@cncopy/shared';

const FORMAT_LABEL: Record<AdSlotFormat, string> = {
  banner: '横向横幅',
  skyscraper: '侧栏竖版',
  sponsors: '赞助商墙',
  popup: '弹窗',
};

const FORMAT_OPTIONS = Object.entries(FORMAT_LABEL).map(([value, label]) => ({ value, label }));

interface AdCampaign {
  id: number;
  name: string;
  type: string;
  target_url: string | null;
  creative: Record<string, unknown>;
  start_at: string | null;
  end_at: string | null;
  priority: number;
  frequency_cap: { max_impressions: number; window_minutes: number } | null;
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

interface AdSlot {
  id: number;
  slot_key: string;
  name: string;
  format: AdSlotFormat;
  allowed_formats: string[] | null;
  reserved_height: number | null;
  enabled: boolean;
}

type CampaignForm = {
  name: string;
  target_url: string;
  image_url: string;
  alt: string;
  priority: string;
  maximum: string; minutes: string;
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

type SlotForm = {
  name: string;
  format: AdSlotFormat;
  reserved_height: string;
  allowed_formats: string;
};

interface ProjectSite {
  id: number;
  domain: string;
  name_zh: string | null;
}

// 广告位定义统一来自 /api/ad-slots(ad_slots 表),避免与 seed/enum 多处重复。
const EMPTY_SLOT: SlotForm = { name: '', format: 'banner', reserved_height: '90', allowed_formats: '' };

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
  maximum: '', minutes: '1440',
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
  const [tab, setTab] = useState<'campaigns' | 'placements' | 'slots' | 'performance'>('campaigns');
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

  const [slots, setSlots] = useState<AdSlot[]>([]);
  const [slotForm, setSlotForm] = useState<SlotForm>(EMPTY_SLOT);
  const [editingSlot, setEditingSlot] = useState<AdSlot | null>(null);
  const [slotErrors, setSlotErrors] = useState<FieldErrors>({});
  const [showSlotForm, setShowSlotForm] = useState(false);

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

  async function loadSlots() {
    try {
      const data = await apiGet<{ slots: AdSlot[] }>('/api/ad-slots', { toast: false });
      setSlots(data.slots ?? []);
    } catch {
      // 静默。
    }
  }

  useEffect(() => {
    void loadSlots();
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
    else if (tab === 'placements') void loadPlacements();
  }, [tab]);

  async function submitCampaign() {
    const errs = validateFields(campaignForm, [
      req('name', '活动名称'),
      req('target_url', '目标 URL'),
      // 创意图必填:解析层对无图活动直接跳过,缺失则前台永不展示且后台无感知(静默死亡)。
      req('image_url', '创意图片 URL'),
      int('priority', '优先级'),
      int('weight', '权重'),
    ]);
    if (campaignForm.maximum.trim()) {
      const max = Number(campaignForm.maximum), minutes = Number(campaignForm.minutes);
      if (!Number.isInteger(max) || max < 1 || max > 1000) errs.maximum = '请输入 1 到 1000 的整数';
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 525600) errs.minutes = '请输入 1 到 525600 的整数';
    }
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
        frequency_cap: campaignForm.maximum.trim() ? {
          max_impressions: Number(campaignForm.maximum), window_minutes: Number(campaignForm.minutes),
        } : null,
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

  async function toggleSlot(s: AdSlot) {
    setBusy(true);
    try {
      await apiPatch(`/api/ad-slots/${encodeURIComponent(s.slot_key)}`, { enabled: !s.enabled });
      showToast(s.enabled ? '已停用' : '已启用', 'success');
      void loadSlots();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function submitSlot() {
    const errs = validateFields(slotForm, [
      req('name', '名称'),
      int('reserved_height', '预留高度'),
    ]);
    setSlotErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    try {
      const formats = slotForm.allowed_formats.split(',').map((s) => s.trim()).filter(Boolean);
      const body = {
        name: slotForm.name,
        format: slotForm.format,
        reserved_height: Number(slotForm.reserved_height) || 90,
        allowed_formats: formats,
      };
      if (editingSlot) {
        await apiPatch(`/api/ad-slots/${encodeURIComponent(editingSlot.slot_key)}`, body);
        showToast('广告位已更新', 'success');
      }
      setShowSlotForm(false);
      setEditingSlot(null);
      setSlotForm(EMPTY_SLOT);
      setSlotErrors({});
      void loadSlots();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  function openEditSlot(s: AdSlot) {
    setEditingSlot(s);
    setSlotForm({
      name: s.name,
      format: s.format ?? 'banner',
      reserved_height: String(s.reserved_height ?? 90),
      allowed_formats: (s.allowed_formats ?? []).join(', '),
    });
    setSlotErrors({});
    setShowSlotForm(true);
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
      maximum: String(c.frequency_cap?.max_impressions ?? ''),
      minutes: String(c.frequency_cap?.window_minutes ?? 1440),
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
      <PageHeader
        title="广告管理"
        description="管理广告活动与广告位投放"
        actions={
          <Button onClick={() => {
            setEditingCampaign(null);
            setCampaignForm(EMPTY_CAMPAIGN);
            setCampaignErrors({});
            setShowCampaignForm(true);
          }}>新建活动</Button>
        }
      />

      {/* Tabs */}
      <div className="mb-4">
        <SegmentedControl
          options={[
            { value: 'campaigns', label: '广告活动' },
            { value: 'placements', label: '广告位投放' },
            { value: 'performance', label: '效果排行' },
            { value: 'slots', label: '广告位定义' },
          ]}
          value={tab}
          onChange={(k) => setTab(k)}
        />
      </div>

      {tab === 'performance' ? <Performance /> : tab === 'campaigns' ? (
        <CampaignsView
          campaigns={campaigns}
          loading={loading}
          onEdit={openEditCampaign}
          onToggle={(c) => void toggleCampaign(c)}
          onDelete={setDeleteCampaign}
        />
      ) : tab === 'placements' ? (
        <PlacementsView
          placements={placements}
          slots={slots}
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
      ) : (
        <SlotsView slots={slots} loading={loading} onEdit={openEditSlot} onToggle={(s) => void toggleSlot(s)} />
      )}

      {/* Campaign Form Modal */}
      <Modal open={showCampaignForm} onClose={() => setShowCampaignForm(false)} title={editingCampaign ? `编辑活动 — ${editingCampaign.name}` : '新建广告活动'} size="lg" footer={<><Button variant="ghost" onClick={() => setShowCampaignForm(false)}>取消</Button><Button loading={busy} onClick={() => void submitCampaign()}>{editingCampaign ? '保存' : '创建'}</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="活动名称" value={campaignForm.name} error={campaignErrors.name} onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} />
          <Input label="目标 URL" value={campaignForm.target_url} error={campaignErrors.target_url} onChange={(e) => setCampaignForm({ ...campaignForm, target_url: e.target.value })} placeholder="https://…" />
          <Input label="创意图片 URL" value={campaignForm.image_url} onChange={(e) => setCampaignForm({ ...campaignForm, image_url: e.target.value })} placeholder="https://…/banner.png" />
          <Input label="替代文字" value={campaignForm.alt} onChange={(e) => setCampaignForm({ ...campaignForm, alt: e.target.value })} />
          <Input label="优先级" value={campaignForm.priority} error={campaignErrors.priority} onChange={(e) => setCampaignForm({ ...campaignForm, priority: e.target.value })} />
          <Input label="每访客最多曝光（留空关闭活动频控）" value={campaignForm.maximum} error={campaignErrors.maximum} onChange={e => setCampaignForm({ ...campaignForm, maximum: e.target.value })} />
          <Input label="滚动窗口（分钟，1440 为一天）" value={campaignForm.minutes} error={campaignErrors.minutes} onChange={e => setCampaignForm({ ...campaignForm, minutes: e.target.value })} />
          <Input label="权重" value={campaignForm.weight} error={campaignErrors.weight} onChange={(e) => setCampaignForm({ ...campaignForm, weight: e.target.value })} />
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">开始时间</label>
            <input type="datetime-local" value={campaignForm.start_at} onChange={(e) => setCampaignForm({ ...campaignForm, start_at: e.target.value })} className="w-full rounded border border-[var(--color-border)] px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">结束时间</label>
            <input type="datetime-local" value={campaignForm.end_at} onChange={(e) => setCampaignForm({ ...campaignForm, end_at: e.target.value })} className="w-full rounded border border-[var(--color-border)] px-3 py-2 text-sm" />
          </div>
        </div>
        {campaignForm.image_url && (
          <div className="mt-4 rounded-lg border border-[var(--color-border)] p-3">
            <p className="mb-2 text-xs font-medium text-[var(--color-muted-foreground)]">创意预览</p>
            <img src={campaignForm.image_url} alt={campaignForm.alt || 'preview'} className="max-h-24 rounded object-contain" />
          </div>
        )}
      </Modal>

      {/* Placement Form Modal */}
      <Modal open={showPlacementForm} onClose={() => setShowPlacementForm(false)} title={editingPlacement ? '编辑投放' : '新建广告位投放'} size="lg" footer={<><Button variant="ghost" onClick={() => setShowPlacementForm(false)}>取消</Button><Button loading={busy} onClick={() => void submitPlacement()}>{editingPlacement ? '保存' : '创建'}</Button></>}>
        <PlacementFormFields
          form={placementForm}
          setForm={setPlacementForm}
          errors={placementErrors}
          campaigns={campaigns}
          sites={sites}
          slots={slots}
        />
      </Modal>

      {/* Slot Form Modal */}
      <Modal open={showSlotForm} onClose={() => setShowSlotForm(false)} title={editingSlot ? `编辑广告位 — ${editingSlot.name}` : '编辑广告位'} size="lg" footer={<><Button variant="ghost" onClick={() => setShowSlotForm(false)}>取消</Button><Button loading={busy} onClick={() => void submitSlot()}>保存</Button></>}>
        <SlotFormFields form={slotForm} setForm={setSlotForm} errors={slotErrors} />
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
    { key: 'id', header: 'ID', sortable: true, render: (c) => <span className="text-[var(--color-muted-foreground)]">#{c.id}</span> },
    {
      key: 'name',
      header: '名称',
      sortable: true,
      render: (c) => {
        const cr = (c.creative ?? {}) as Record<string, unknown>;
        const hasImage = typeof cr.image_url === 'string' && cr.image_url;
        return (
          <div className="flex items-center gap-2">
            <span className="font-medium text-[var(--color-foreground)]">{c.name}</span>
            {c.enabled && !hasImage && (
              <Badge variant="danger">缺创意图</Badge>
            )}
          </div>
        );
      },
    },
    { key: 'priority', header: '优先级', sortable: true, render: (c) => <span className="text-[var(--color-muted-foreground)]">{c.priority}</span> },
    { key: 'schedule', header: '排期', render: (c) => <span className="text-xs text-[var(--color-muted-foreground)]">{c.start_at ? new Date(c.start_at).toLocaleDateString('zh-CN') : '—'} ~ {c.end_at ? new Date(c.end_at).toLocaleDateString('zh-CN') : '—'}</span> },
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
        <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索活动名称" />
      </div>
      {loading ? (
        <div className="space-y-2 py-8" aria-busy="true">{Array.from({ length: 5 }).map((_, i) => (<Skeleton key={i} variant="rect" height="2.5rem" />))}</div>
      ) : campaigns.length === 0 ? (
        <p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无广告活动</p>
      ) : (
        <>
          <Table columns={columns} data={table.rows} rowKey={(c) => String(c.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      )}
    </Card>
  );
}

function PlacementsView({ placements, slots, loading, onEdit, onDelete, onCreate }: {
  placements: AdPlacement[];
  slots: AdSlot[];
  loading: boolean;
  onEdit: (p: AdPlacement) => void;
  onDelete: (p: AdPlacement) => void;
  onCreate: () => void;
}) {
  const slotName = (key: string) => slots.find((s) => s.slot_key === key)?.name ?? key;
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
    { key: 'id', header: 'ID', sortable: true, render: (p) => <span className="text-[var(--color-muted-foreground)]">#{p.id}</span> },
    { key: 'slot_key', header: '广告位', sortable: true, render: (p) => <span className="text-[var(--color-muted-foreground)]">{slotName(p.slot_key)}</span> },
    { key: 'campaign_id', header: '活动', render: (p) => <span className="text-[var(--color-muted-foreground)]">#{p.campaign_id}</span> },
    { key: 'site_id', header: '站点', render: (p) => <span className="text-[var(--color-muted-foreground)]">#{p.site_id}</span> },
    { key: 'rules', header: '规则', render: (p) => <span className="text-xs text-[var(--color-muted-foreground)]">{[p.page_rule, p.device_rule].filter(Boolean).join(' · ') || '—'}</span> },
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
        <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索广告位" />
        <Button size="sm" variant="secondary" onClick={onCreate}>新建投放</Button>
      </div>
      {loading ? (
        <div className="space-y-2 py-8" aria-busy="true">{Array.from({ length: 5 }).map((_, i) => (<Skeleton key={i} variant="rect" height="2.5rem" />))}</div>
      ) : placements.length === 0 ? (
        <p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无广告位投放</p>
      ) : (
        <>
          <Table columns={columns} data={table.rows} rowKey={(p) => String(p.id)} sortKey={table.sortKey ?? undefined} sortDir={table.sortDir} onSort={table.onSort} />
          <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
        </>
      )}
    </Card>
  );
}

function PlacementFormFields({ form, setForm, errors, campaigns, sites, slots }: {
  form: PlacementForm;
  setForm: (f: PlacementForm) => void;
  errors: FieldErrors;
  campaigns: AdCampaign[];
  sites: ProjectSite[];
  slots: AdSlot[];
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Select label="广告活动" value={form.campaign_id} error={errors.campaign_id} onChange={(e) => setForm({ ...form, campaign_id: e.target.value })} options={[{ value: '', label: '选择活动' }, ...campaigns.map((c) => ({ value: String(c.id), label: `${c.name} (#${c.id})` }))]} />
      <Select label="站点" value={form.site_id} error={errors.site_id} onChange={(e) => setForm({ ...form, site_id: e.target.value })} options={[{ value: '', label: '选择站点' }, ...sites.map((s) => ({ value: String(s.id), label: `${s.name_zh ?? s.domain} (#${s.id})` }))]} />
      <Select label="广告位" value={form.slot_key} error={errors.slot_key} onChange={(e) => setForm({ ...form, slot_key: e.target.value })} options={slots.map((s) => ({ value: s.slot_key, label: `${s.name} (${s.slot_key})` }))} />
      <Input label="页面规则 (可选)" value={form.page_rule} onChange={(e) => setForm({ ...form, page_rule: e.target.value })} placeholder="如 /download" />
      <Input label="设备规则 (可选)" value={form.device_rule} onChange={(e) => setForm({ ...form, device_rule: e.target.value })} placeholder="如 desktop" />
    </div>
  );
}

function SlotsView({ slots, loading, onEdit, onToggle }: {
  slots: AdSlot[];
  loading: boolean;
  onEdit: (s: AdSlot) => void;
  onToggle: (s: AdSlot) => void;
}) {
  const columns: Column<AdSlot>[] = [
    { key: 'slot_key', header: 'Slot Key', render: (s) => <code className="rounded bg-[var(--color-background)] px-1.5 py-0.5 text-xs text-[var(--color-muted-foreground)]">{s.slot_key}</code> },
    { key: 'name', header: '名称', render: (s) => <span className="font-medium text-[var(--color-foreground)]">{s.name}</span> },
    { key: 'format', header: '形态', render: (s) => <Badge variant="default">{FORMAT_LABEL[s.format] ?? s.format}</Badge> },
    { key: 'reserved_height', header: '预留高度', render: (s) => <span className="text-[var(--color-muted-foreground)]">{s.reserved_height != null ? `${s.reserved_height}px` : '—'}</span> },
    { key: 'formats', header: '格式白名单', render: (s) => <span className="text-xs text-[var(--color-muted-foreground)]">{s.allowed_formats?.length ? s.allowed_formats.join(', ') : '不限'}</span> },
    { key: 'enabled', header: '状态', render: (s) => <Badge variant={s.enabled ? 'success' : 'default'}>{s.enabled ? '启用' : '停用'}</Badge> },
    {
      key: 'actions',
      header: '操作',
      render: (s) => (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => onEdit(s)}>编辑</Button>
          <Button size="sm" variant="outline" onClick={() => onToggle(s)}>{s.enabled ? '停用' : '启用'}</Button>
        </div>
      ),
    },
  ];

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-[var(--color-muted-foreground)]">广告位定义（形态/预留高度/格式白名单/开关），投放表单与前端展示均以这里为准。</p>
      </div>
      {loading ? (
        <div className="space-y-2 py-8" aria-busy="true">{Array.from({ length: 5 }).map((_, i) => (<Skeleton key={i} variant="rect" height="2.5rem" />))}</div>
      ) : slots.length === 0 ? (
        <p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无广告位定义，请先运行 seed</p>
      ) : (
        <Table columns={columns} data={slots} rowKey={(s) => String(s.id)} />
      )}
    </Card>
  );
}

function SlotFormFields({ form, setForm, errors }: {
  form: SlotForm;
  setForm: (f: SlotForm) => void;
  errors: FieldErrors;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input label="名称" value={form.name} error={errors.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      <Select label="形态" value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value as AdSlotFormat })} options={FORMAT_OPTIONS} />
      <Input label="预留高度 (px)" value={form.reserved_height} error={errors.reserved_height} onChange={(e) => setForm({ ...form, reserved_height: e.target.value })} />
      <div className="sm:col-span-2">
        <Input label="格式白名单 (逗号分隔，留空=不限)" value={form.allowed_formats} onChange={(e) => setForm({ ...form, allowed_formats: e.target.value })} placeholder="image" />
      </div>
    </div>
  );
}
