'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Drawer, EmptyState, Input, Pagination, Select, Skeleton, Table, showToast, type Column } from '@cncopy/ui';
import { apiDelete, apiGet } from '@/lib/api-client';
import { loginStatusLabel, loginStatusTone } from '@/lib/presentation';
import { rangeToParams, type RangeKey } from '@/lib/time-range';
import { IpBadge } from '@/components/IpBadge';
import { RangeChips } from '@/components/RangeChips';

interface LoginLog {
  id: number;
  username: string;
  ip: string;
  address: string | null;
  method: string;
  status: string;
  user_agent: string | null;
  message: string | null;
  created_at: string;
}

const PAGE_SIZE = 20;

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'success', label: '成功' },
  { value: 'fail', label: '失败' },
  { value: 'lockout', label: '锁定' },
];

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function LoginLogTab() {
  const [logs, setLogs] = useState<LoginLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<RangeKey>('7d');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<LoginLog | null>(null);
  const [pruning, setPruning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('pageSize', String(PAGE_SIZE));
      if (status) params.set('status', status);
      if (query.trim()) params.set('query', query.trim());
      const rp = rangeToParams(range);
      if (rp.from) params.set('from', rp.from);
      if (rp.to) params.set('to', rp.to);
      const data = await apiGet<{ logs: LoginLog[]; total: number }>(`/api/login-logs?${params.toString()}`, { toast: false });
      setLogs(data.logs ?? []);
      setTotal(data.total ?? 0);
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }, [page, status, query, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: Column<LoginLog>[] = [
    {
      key: 'created_at',
      header: '时间',
      render: (l) => <span className="whitespace-nowrap text-xs text-[var(--color-muted-foreground)]">{formatTime(l.created_at)}</span>,
    },
    {
      key: 'username',
      header: '用户名',
      render: (l) => <span className="font-medium">{l.username || <span className="text-[var(--color-muted-foreground)]">(空)</span>}</span>,
    },
    { key: 'status', header: '状态', render: (l) => <Badge variant={loginStatusTone(l.status)}>{loginStatusLabel(l.status)}</Badge> },
    { key: 'ip', header: 'IP', render: (l) => <IpBadge text={l.ip} /> },
    {
      key: 'address',
      header: '来源',
      render: (l) => <span className="text-sm text-[var(--color-muted-foreground)]">{l.address || '—'}</span>,
    },
    {
      key: 'user_agent',
      header: '设备',
      render: (l) => (
        <span className="block max-w-[240px] truncate text-xs text-[var(--color-muted-foreground)]" title={l.user_agent ?? ''}>
          {l.user_agent || '—'}
        </span>
      ),
    },
  ];

  function resetToFirst() {
    setPage(1);
  }

  async function prune() {
    setPruning(true);
    try {
      const days = 30;
      const res = await apiDelete<{ removed: number }>(`/api/login-logs?days=${days}`);
      showToast(`已清理 ${res.removed} 条 ${days} 天前的登录日志`, 'success');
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
          <Select value={status} onChange={(e) => { setStatus(e.target.value); resetToFirst(); }} options={STATUS_OPTIONS} />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索 IP / 用户名 / 原因" className="w-56" />
        </div>
        <Button variant="outline" size="sm" loading={pruning} onClick={() => void prune()}>
          清理 30 天前
        </Button>
      </div>

      <div className="mb-4">
        <RangeChips value={range} onChange={(r) => { setRange(r); resetToFirst(); }} />
      </div>

      <Card>
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} variant="rect" height="3rem" />
            ))}
          </div>
        ) : logs.length === 0 ? (
          <EmptyState title="暂无登录记录" description="调整筛选条件或时间范围试试" />
        ) : (
          <Table columns={columns} data={logs} rowKey={(l) => String(l.id)} onRowClick={(l) => setSelected(l)} />
        )}

        {!loading && total > PAGE_SIZE && (
          <div className="border-t border-[var(--color-border)] p-4">
            <Pagination current={page} total={total} pageSize={PAGE_SIZE} onChange={setPage} />
          </div>
        )}
      </Card>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title={`登录详情 #${selected?.id ?? ''}`} width="md">
        {selected && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={loginStatusTone(selected.status)}>{loginStatusLabel(selected.status)}</Badge>
              <span className="font-medium">{selected.username || '(空)'}</span>
            </div>

            <dl className="space-y-2.5 text-sm">
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">时间</dt>
                <dd>{formatTime(selected.created_at)}</dd>
              </div>
              <div className="flex items-center">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">IP</dt>
                <dd><IpBadge text={selected.ip} /></dd>
              </div>
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">来源</dt>
                <dd>{selected.address || '—'}</dd>
              </div>
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">方式</dt>
                <dd>{selected.method}</dd>
              </div>
              {selected.message && (
                <div className="flex">
                  <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">原因</dt>
                  <dd>{selected.message}</dd>
                </div>
              )}
              <div className="flex">
                <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">User-Agent</dt>
                <dd className="break-all text-xs">{selected.user_agent || '—'}</dd>
              </div>
            </dl>
          </div>
        )}
      </Drawer>
    </div>
  );
}
