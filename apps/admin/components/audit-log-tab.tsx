'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, Drawer, EmptyState, Pagination, Select, Skeleton, Table, showToast, type Column } from '@cncopy/ui';
import { apiDelete, apiGet, useApi } from '@/lib/api-client';
import { actionLabel, actionTone, entityIcon, entityLabel } from '@/lib/presentation';
import { rangeToParams, type RangeKey } from '@/lib/time-range';
import DiffView from '@/components/DiffView';
import { IpBadge } from '@/components/IpBadge';
import { RangeChips } from '@/components/RangeChips';

interface AuditLog {
  id: number;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: number | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip_hash: string | null;
  created_at: string;
}

interface Facets {
  actions: string[];
  entity_types: string[];
  actors: string[];
}

const PAGE_SIZE = 20;

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function AuditLogTab() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [actor, setActor] = useState('');
  const [range, setRange] = useState<RangeKey>('24h');
  const [danger, setDanger] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<AuditLog | null>(null);
  const [pruning, setPruning] = useState(false);

  const facetsApi = useApi<Facets>(() => apiGet('/api/audit/facets', { toast: false }), []);
  const facets = facetsApi.data;

  const actionOptions = useMemo(
    () => [
      { value: '', label: '全部操作' },
      ...(facets?.actions ?? []).map((a) => ({ value: a, label: actionLabel(a) })),
    ],
    [facets],
  );

  const entityOptions = useMemo(
    () => [
      { value: '', label: '全部实体' },
      ...(facets?.entity_types ?? []).map((e) => ({ value: e, label: entityLabel(e) })),
    ],
    [facets],
  );

  const actorOptions = useMemo(
    () => [
      { value: '', label: '全部操作人' },
      ...(facets?.actors ?? []).map((a) => ({ value: a, label: a })),
    ],
    [facets],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('pageSize', String(PAGE_SIZE));
      if (action) params.set('action', action);
      if (entityType) params.set('entity_type', entityType);
      if (actor) params.set('actor', actor);
      if (danger) params.set('danger', '1');
      const rp = rangeToParams(range);
      if (rp.from) params.set('from', rp.from);
      if (rp.to) params.set('to', rp.to);
      const data = await apiGet<{ logs: AuditLog[]; total: number }>(`/api/audit?${params.toString()}`, { toast: false });
      setLogs(data.logs ?? []);
      setTotal(data.total ?? 0);
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }, [page, action, entityType, actor, range, danger]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: Column<AuditLog>[] = [
    {
      key: 'created_at',
      header: '时间',
      render: (l) => <span className="whitespace-nowrap text-xs text-[var(--color-muted-foreground)]">{formatTime(l.created_at)}</span>,
    },
    {
      key: 'action',
      header: '操作',
      render: (l) => <Badge variant={actionTone(l.action)}>{actionLabel(l.action)}</Badge>,
    },
    {
      key: 'entity_type',
      header: '实体',
      render: (l) => (
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden>{entityIcon(l.entity_type)}</span>
          <span>{entityLabel(l.entity_type)}</span>
          {l.entity_id != null && <span className="text-xs text-[var(--color-muted-foreground)]">#{l.entity_id}</span>}
        </span>
      ),
    },
    {
      key: 'actor',
      header: '操作人',
      render: (l) => <span className={l.actor === 'anonymous' ? 'text-[var(--color-muted-foreground)]' : ''}>{l.actor || '—'}</span>,
    },
    { key: 'ip_hash', header: 'IP', render: (l) => <IpBadge text={l.ip_hash} truncate /> },
  ];

  function resetToFirst() {
    setPage(1);
  }

  async function prune() {
    setPruning(true);
    try {
      const days = 90;
      const res = await apiDelete<{ removed: number }>(`/api/audit?days=${days}`);
      showToast(`已清理 ${res.removed} 条 ${days} 天前的操作日志`, 'success');
      void load();
    } catch {
      // 错误已 toast。
    } finally {
      setPruning(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={action} onChange={(e) => { setAction(e.target.value); resetToFirst(); }} options={actionOptions} />
          <Select value={entityType} onChange={(e) => { setEntityType(e.target.value); resetToFirst(); }} options={entityOptions} />
          <Select value={actor} onChange={(e) => { setActor(e.target.value); resetToFirst(); }} options={actorOptions} />
        </div>
        <Button variant="outline" size="sm" loading={pruning} onClick={() => void prune()}>
          清理 90 天前
        </Button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <RangeChips value={range} onChange={(r) => { setRange(r); resetToFirst(); }} />
        <span className="mx-1 h-4 w-px bg-[var(--color-border)]" />
        <button
          type="button"
          onClick={() => { setDanger((v) => !v); resetToFirst(); }}
          className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
            danger
              ? 'bg-[var(--color-danger)] text-[var(--color-danger-foreground)]'
              : 'text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)]'
          }`}
        >
          危险操作
        </button>
      </div>

      <Card>
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} variant="rect" height="3rem" />
            ))}
          </div>
        ) : logs.length === 0 ? (
          <EmptyState title="暂无审计记录" description="调整筛选条件或时间范围试试" />
        ) : (
          <Table columns={columns} data={logs} rowKey={(l) => String(l.id)} onRowClick={(l) => setSelected(l)} />
        )}

        {!loading && total > PAGE_SIZE && (
          <div className="border-t border-[var(--color-border)] p-4">
            <Pagination current={page} total={total} pageSize={PAGE_SIZE} onChange={setPage} />
          </div>
        )}
      </Card>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title={`审计详情 #${selected?.id ?? ''}`} width="lg">
        {selected && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={actionTone(selected.action)}>{actionLabel(selected.action)}</Badge>
              <Badge variant="default">
                {entityIcon(selected.entity_type)} {entityLabel(selected.entity_type)}
                {selected.entity_id != null ? ` #${selected.entity_id}` : ''}
              </Badge>
            </div>

            <dl className="space-y-2.5 text-sm">
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">时间</dt>
                <dd>{formatTime(selected.created_at)}</dd>
              </div>
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">操作人</dt>
                <dd>{selected.actor || '—'}</dd>
              </div>
              <div className="flex items-center">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">IP</dt>
                <dd><IpBadge text={selected.ip_hash} /></dd>
              </div>
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">动作标识</dt>
                <dd><code className="text-xs">{selected.action}</code></dd>
              </div>
            </dl>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-[var(--color-foreground)]">字段变更</h3>
              <DiffView before={selected.before} after={selected.after} />
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
