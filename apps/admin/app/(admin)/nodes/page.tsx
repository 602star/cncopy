'use client';

import { useEffect, useState } from 'react';
import { Line, LineChart, ResponsiveContainer, YAxis } from 'recharts';
import {
  Badge,
  Button,
  Card,
  Input,
  Table,
  Modal,
  ConfirmDialog,
  Skeleton,
  showToast,
  type Column,
} from '@cncopy/ui';
import { apiGet, apiPost, apiPatch, apiDelete, useApi } from '@/lib/api-client';
import { validateFields, req, int, positive, type FieldErrors } from '@/lib/form-validation';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';

interface NodeMetric {
  bandwidth_usage: number | null;
  cache_hit_ratio: number | null;
  active_connections: number;
  disk_usage: number | null;
  cpu_percent: number | null;
  memory_bytes: number | null;
  healthy: boolean;
  reported_at: string;
}

interface Node {
  id: number;
  node_id: string;
  name: string;
  endpoint: string;
  region: string;
  max_bandwidth_mbps: number;
  weight: number;
  enabled: boolean;
  last_heartbeat_at: string | null;
  routable: boolean;
  health: 'disabled' | 'offline' | 'stale' | 'unhealthy' | 'ready';
  latest: NodeMetric | null;
}

type NodeForm = {
  node_id: string;
  name: string;
  endpoint: string;
  region: string;
  max_bandwidth_mbps: string;
  weight: string;
};

const EMPTY_FORM: NodeForm = {
  node_id: '',
  name: '',
  endpoint: '',
  region: 'default',
  max_bandwidth_mbps: '1000',
  weight: '5',
};

const healthLabel = {disabled:'已禁用', offline:'心跳超时', stale:'指标过期', unhealthy:'健康检查失败', ready:'在线'};
function isOnline(n: Node): boolean {
  return n.health === 'ready';
}

/** 内存字节数可读化(网关进程 RSS)。 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function NodesPage() {
  const { data, loading, error: loadError, reload } = useApi<{ nodes: Node[] }>(
    () => apiGet('/api/nodes', { toast: false }),
    [],
  );
  const nodes = data?.nodes ?? [];
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void reload(); }, 30_000);
    return () => clearInterval(timer);
  }, [reload]);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Node | null>(null);
  const [form, setForm] = useState<NodeForm>(EMPTY_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  const [historyTarget, setHistoryTarget] = useState<Node | null>(null);
  const [history, setHistory] = useState<NodeMetric[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Node | null>(null);

  const onlineCount = nodes.filter(isOnline).length;
  const unhealthyCount = nodes.filter((n) => n.enabled && !isOnline(n)).length;

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setErrors({});
    setShowForm(true);
  }

  function openEdit(n: Node) {
    setEditing(n);
    setForm({
      node_id: n.node_id,
      name: n.name,
      endpoint: n.endpoint,
      region: n.region,
      max_bandwidth_mbps: String(n.max_bandwidth_mbps),
      weight: String(n.weight),
    });
    setErrors({});
    setShowForm(true);
  }

  async function submit() {
    const errs = validateFields(form, [
      req('node_id', '节点 ID'),
      req('name', '名称'),
      req('endpoint', '地址'),
      positive('max_bandwidth_mbps', '最大带宽'),
      int('weight', '权重'),
    ]);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    try {
      const body = {
        node_id: form.node_id,
        name: form.name,
        endpoint: form.endpoint,
        region: form.region || 'default',
        max_bandwidth_mbps: Number(form.max_bandwidth_mbps),
        weight: Number(form.weight),
      };
      if (editing) {
        await apiPatch(`/api/nodes/${editing.id}`, body);
        showToast('节点已更新', 'success');
      } else {
        await apiPost('/api/nodes', body);
        showToast('节点已添加', 'success');
      }
      setShowForm(false);
      setEditing(null);
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function toggleNode(n: Node) {
    setBusy(true);
    try {
      await apiPatch(`/api/nodes/${n.id}`, { enabled: !n.enabled });
      showToast(n.enabled ? '节点已禁用' : '节点已启用', 'success');
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  async function openHistory(n: Node) {
    setHistoryTarget(n);
    setHistory(null);
    setHistoryLoading(true);
    try {
      const data = await apiGet<{ metrics: NodeMetric[] }>(`/api/nodes/${n.id}/metrics?limit=60`, { toast: false });
      setHistory(data.metrics ?? []);
    } catch {
      // 错误已 toast。
    } finally {
      setHistoryLoading(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiDelete(`/api/nodes/${deleteTarget.id}`);
      showToast('节点已删除', 'success');
      setDeleteTarget(null);
      void reload();
    } catch {
      // 错误已 toast。
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<Node>[] = [
    { key: 'name', header: '节点', render: (n) => (<div><p className="font-medium text-[var(--color-foreground)]">{n.name}</p><p className="text-xs text-[var(--color-muted-foreground)]">{n.endpoint}</p></div>) },
    { key: 'region', header: '区域', render: (n) => <span className="rounded bg-[var(--color-background)] px-1.5 py-0.5 text-xs text-[var(--color-muted-foreground)]">{n.region}</span> },
    { key: 'health', header: '状态', render: (n) => <Badge dot variant={!n.enabled ? 'default' : isOnline(n) ? 'success' : 'danger'}>{n.health === 'ready' && !n.routable ? '在线 · 待配置地址' : healthLabel[n.health]}</Badge> },
    { key: 'bandwidth', header: '带宽', render: (n) => n.latest?.bandwidth_usage != null ? <span className="text-xs text-[var(--color-muted-foreground)]">{`${(n.latest.bandwidth_usage * 100).toFixed(0)}%`}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'cache', header: '缓存命中', render: (n) => n.latest?.cache_hit_ratio != null ? <span className={`text-xs font-medium ${n.latest.cache_hit_ratio > 0.5 ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}>{`${(n.latest.cache_hit_ratio * 100).toFixed(0)}%`}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'cpu', header: 'CPU', render: (n) => n.latest?.cpu_percent != null ? <span className={`text-xs font-medium ${n.latest.cpu_percent >= 80 ? 'text-[var(--color-danger)]' : n.latest.cpu_percent >= 60 ? 'text-[var(--color-warning)]' : 'text-[var(--color-foreground)]'}`}>{`${n.latest.cpu_percent.toFixed(0)}%`}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'memory', header: '内存', render: (n) => n.latest?.memory_bytes != null ? <span className="text-xs text-[var(--color-foreground)]">{formatBytes(n.latest.memory_bytes)}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'weight', header: '权重', render: (n) => <span className="text-[var(--color-muted-foreground)]">{n.weight}</span> },
    {
      key: 'actions',
      header: '操作',
      render: (n) => (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => openEdit(n)}>编辑</Button>
          <Button size="sm" variant="secondary" onClick={() => void openHistory(n)}>指标</Button>
          <Button size="sm" variant="outline" onClick={() => void toggleNode(n)}>{n.enabled ? '禁用' : '启用'}</Button>
          <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(n)}>删除</Button>
        </div>
      ),
    },
  ];

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="节点管理"
        description="最近 60 秒内心跳和指标均有效、健康检查通过的节点可参与调度，恢复后自动加入。"
        actions={<Button onClick={openCreate}>添加节点</Button>}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card><p className="text-sm text-[var(--color-muted-foreground)]">节点总数</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{nodes.length}</p></Card>
        <Card><p className="text-sm text-[var(--color-muted-foreground)]">在线</p><p className="mt-1 text-2xl font-bold text-[var(--color-success)]">{onlineCount}</p></Card>
        <Card><p className="text-sm text-[var(--color-muted-foreground)]">离线/异常</p><p className="mt-1 text-2xl font-bold text-[var(--color-danger)]">{unhealthyCount}</p></Card>
      </div>

      {loading && !data ? (
        <Table columns={columns} data={[]} loading skeletonRows={4} />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : nodes.length === 0 ? (
        <Card><p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无节点，点击「添加节点」注册第一个下载节点</p></Card>
      ) : (
        <Table columns={columns} data={nodes} rowKey={(n) => String(n.id)} />
      )}

      {/* 表单弹窗 */}
      <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? `编辑节点 — ${editing.name}` : '添加节点'} size="lg" footer={<><Button variant="ghost" onClick={() => setShowForm(false)}>取消</Button><Button loading={busy} onClick={() => void submit()}>{editing ? '保存' : '添加'}</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="节点 ID" value={form.node_id} error={errors.node_id} onChange={(e) => setForm({ ...form, node_id: e.target.value })} placeholder="node-sh-01" disabled={!!editing} />
          <Input label="名称" value={form.name} error={errors.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="上海节点" />
          <Input label="地址 (IP/域名)" value={form.endpoint} error={errors.endpoint} onChange={(e) => setForm({ ...form, endpoint: e.target.value })} placeholder="gateway.example.cn:3458" />
          <Input label="区域" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} placeholder="beijing" />
          <Input label="最大带宽 (Mbps)" value={form.max_bandwidth_mbps} error={errors.max_bandwidth_mbps} onChange={(e) => setForm({ ...form, max_bandwidth_mbps: e.target.value })} />
          <Input label="权重 (1-10)" value={form.weight} error={errors.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
        </div>
      </Modal>

      {/* 指标历史弹窗 */}
      <Modal open={!!historyTarget} onClose={() => setHistoryTarget(null)} title={`指标历史 — ${historyTarget?.name ?? ''}`} size="xl">
        {historyLoading ? (
          <div className="space-y-4 py-4" aria-busy="true">{Array.from({ length: 3 }).map((_, i) => (<Skeleton key={i} variant="rect" height="5rem" />))}</div>
        ) : history && history.length > 0 ? (
          <div className="space-y-4">
            <Sparkline label="带宽使用率 (%)" data={history.map((m) => m.bandwidth_usage == null ? null : m.bandwidth_usage * 100)} color="#2563eb" />
            <Sparkline label="缓存命中率 (%)" data={history.map((m) => (m.cache_hit_ratio ?? 0) * 100)} color="#16a34a" />
            <Sparkline label="活跃连接数" data={history.map((m) => m.active_connections)} color="#ea580c" />
            <Sparkline label="进程 CPU 占用率 (%)" data={history.map((m) => m.cpu_percent ?? 0)} color="#dc2626" />
            <Sparkline label="进程内存 (MB)" data={history.map((m) => (m.memory_bytes ?? 0) / (1024 * 1024))} color="#7c3aed" />
          </div>
        ) : (
          <p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无指标数据</p>
        )}
      </Modal>

      <ConfirmDialog open={!!deleteTarget} title="删除节点" message={deleteTarget ? `确定删除节点「${deleteTarget.name}」吗?` : ''} confirmText="删除" loading={busy} onConfirm={() => void confirmDelete()} onCancel={() => setDeleteTarget(null)} />
    </div>
  );
}

function Sparkline({ label, data, color }: { label: string; data: (number | null)[]; color: string }) {
  const chartData = data.map((value, i) => ({ i, value }));
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-[var(--color-muted-foreground)]">{label}</p>
      <div className="h-20 w-full rounded border border-[var(--color-border)] bg-[var(--color-background)]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
            <YAxis hide domain={[0, 'auto']} />
            <Line type="monotone" dataKey="value" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
