'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Drawer, EmptyState, Input, Select, Skeleton, Tabs, showToast } from '@cncopy/ui';
import { apiDelete, apiGet, useApi } from '@/lib/api-client';
import {
  levelLabel,
  levelTone,
  messageLabel,
  serviceLabel,
  serviceTone,
  type Tone,
} from '@/lib/presentation';
import { rangeToParams, type RangeKey } from '@/lib/time-range';
import LogContext from '@/components/LogContext';
import { RangeChips } from '@/components/RangeChips';

interface SystemLog {
  id: number;
  level: string;
  service: string;
  message: string;
  context: Record<string, unknown> | null;
  created_at: string;
}

interface Facets {
  levels: string[];
  services: string[];
}

const PAGE_SIZE = 100;
const AUTO_REFRESH_MS = 5000;

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

const TONE_DOT: Record<Tone, string> = {
  default: 'bg-[var(--color-muted-foreground)]',
  success: 'bg-[var(--color-success)]',
  info: 'bg-[var(--color-info)]',
  warning: 'bg-[var(--color-warning)]',
  danger: 'bg-[var(--color-danger)]',
};

export function SystemLogTab() {
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [level, setLevel] = useState('');
  const [service, setService] = useState('');
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<RangeKey>('24h');
  const [view, setView] = useState('list');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selected, setSelected] = useState<SystemLog | null>(null);
  const [pruning, setPruning] = useState(false);

  const facetsApi = useApi<Facets>(() => apiGet('/api/logs/facets', { toast: false }), []);
  const facets = facetsApi.data;

  const levelOptions = useMemo(
    () => [
      { value: '', label: '全部级别' },
      ...(facets?.levels ?? []).map((lv) => ({ value: lv, label: levelLabel(lv) })),
    ],
    [facets],
  );

  const serviceOptions = useMemo(
    () => [
      { value: '', label: '全部服务' },
      ...(facets?.services ?? []).map((sv) => ({ value: sv, label: serviceLabel(sv) })),
    ],
    [facets],
  );

  const filtersRef = useRef({ level, service, query, range });
  filtersRef.current = { level, service, query, range };

  const load = useCallback(
    async (reset: boolean) => {
      if (reset) setLoading(true);
      try {
        const { level: lv, service: sv, query: q, range: rg } = filtersRef.current;
        const params = new URLSearchParams();
        params.set('limit', String(PAGE_SIZE));
        if (!reset && nextBefore !== null) params.set('before', String(nextBefore));
        if (lv) params.set('level', lv);
        if (sv) params.set('service', sv);
        if (q.trim()) params.set('query', q.trim());
        const rp = rangeToParams(rg);
        if (rp.from) params.set('from', rp.from);
        if (rp.to) params.set('to', rp.to);
        const data = await apiGet<{ logs: SystemLog[]; next_before: number | null }>(
          `/api/logs?${params.toString()}`,
          { toast: false },
        );
        setLogs((prev) => (reset ? data.logs ?? [] : [...prev, ...(data.logs ?? [])]));
        setNextBefore(data.next_before ?? null);
      } catch {
        // 错误已 toast。
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [nextBefore],
  );

  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level, service, query, range]);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(() => {
      void load(true);
    }, AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [autoRefresh, level, service, query, range, load]);

  function loadMore() {
    if (nextBefore === null) return;
    setLoadingMore(true);
    void load(false);
  }

  async function prune() {
    setPruning(true);
    try {
      const days = 7;
      const res = await apiDelete<{ removed: number }>(`/api/logs?days=${days}`);
      showToast(`已清理 ${res.removed} 条 ${days} 天前的日志`, 'success');
      void load(true);
    } catch {
      // 错误已 toast。
    } finally {
      setPruning(false);
    }
  }

  function setLevelFilter(lv: string) {
    setLevel((cur) => (cur === lv ? '' : lv));
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索消息关键字" className="w-56" />
          <Select value={level} onChange={(e) => setLevel(e.target.value)} options={levelOptions} />
          <Select value={service} onChange={(e) => setService(e.target.value)} options={serviceOptions} />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setAutoRefresh((v) => !v)}>
            {autoRefresh ? '⏸ 暂停自动刷新' : '▶ 开启自动刷新'}
          </Button>
          <Button variant="outline" size="sm" loading={pruning} onClick={() => void prune()}>
            清理 7 天前
          </Button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <RangeChips value={range} onChange={setRange} />
        <span className="mx-1 h-4 w-px bg-[var(--color-border)]" />
        <button
          type="button"
          onClick={() => setLevelFilter('error')}
          className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
            level === 'error'
              ? 'bg-[var(--color-danger)] text-[var(--color-danger-foreground)]'
              : 'text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)]'
          }`}
        >
          只看错误
        </button>
        <button
          type="button"
          onClick={() => setLevelFilter('warn')}
          className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
            level === 'warn'
              ? 'bg-[var(--color-warning)] text-[var(--color-warning-foreground)]'
              : 'text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)]'
          }`}
        >
          只看警告
        </button>
      </div>

      <div className="mb-4">
        <Tabs
          items={[
            { key: 'list', label: '列表' },
            { key: 'timeline', label: '时间轴' },
          ]}
          activeKey={view}
          onChange={setView}
        />
      </div>

      <Card>
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} variant="rect" height="3rem" />
            ))}
          </div>
        ) : logs.length === 0 ? (
          <EmptyState title="暂无运行日志" description="调整筛选条件或时间范围试试" />
        ) : view === 'list' ? (
          <ListView logs={logs} onSelect={setSelected} />
        ) : (
          <TimelineView logs={logs} onSelect={setSelected} />
        )}

        {!loading && nextBefore !== null && (
          <div className="border-t border-[var(--color-border)] p-4">
            <Button variant="secondary" size="sm" loading={loadingMore} onClick={loadMore}>
              加载更多
            </Button>
          </div>
        )}
      </Card>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title="日志详情" width="lg">
        {selected && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={levelTone(selected.level)}>{levelLabel(selected.level)}</Badge>
              <Badge variant={serviceTone(selected.service)}>{serviceLabel(selected.service)}</Badge>
            </div>

            <dl className="space-y-2.5 text-sm">
              <div className="flex">
                <dt className="w-20 shrink-0 text-[var(--color-muted-foreground)]">时间</dt>
                <dd>{formatTime(selected.created_at)}</dd>
              </div>
              <div className="flex">
                <dt className="w-20 shrink-0 text-[var(--color-muted-foreground)]">服务</dt>
                <dd>{serviceLabel(selected.service)}</dd>
              </div>
              <div className="flex">
                <dt className="w-20 shrink-0 text-[var(--color-muted-foreground)]">消息</dt>
                <dd>{messageLabel(selected.message)}</dd>
              </div>
            </dl>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-[var(--color-foreground)]">上下文</h3>
              <LogContext message={selected.message} context={selected.context} />
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

function ListView({ logs, onSelect }: { logs: SystemLog[]; onSelect: (l: SystemLog) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-[var(--color-border)]">
          <tr>
            <th className="px-4 py-3 font-semibold text-[var(--color-foreground)]">时间</th>
            <th className="px-4 py-3 font-semibold text-[var(--color-foreground)]">级别</th>
            <th className="px-4 py-3 font-semibold text-[var(--color-foreground)]">服务</th>
            <th className="px-4 py-3 font-semibold text-[var(--color-foreground)]">消息</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border)] bg-[var(--color-card-background)]">
          {logs.map((l) => (
            <tr key={l.id} className="cursor-pointer transition-colors hover:bg-[var(--color-border)]" onClick={() => onSelect(l)}>
              <td className="whitespace-nowrap px-4 py-3 text-xs text-[var(--color-muted-foreground)]">{formatTime(l.created_at)}</td>
              <td className="px-4 py-3"><Badge variant={levelTone(l.level)}>{levelLabel(l.level)}</Badge></td>
              <td className="px-4 py-3"><Badge variant={serviceTone(l.service)}>{serviceLabel(l.service)}</Badge></td>
              <td className="px-4 py-3 text-[var(--color-foreground)]">{messageLabel(l.message)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TimelineView({ logs, onSelect }: { logs: SystemLog[]; onSelect: (l: SystemLog) => void }) {
  return (
    <div className="relative px-4 py-4 pl-10">
      <div className="absolute bottom-2 left-[1.55rem] top-2 w-px bg-[var(--color-border)]" />
      <div className="space-y-4">
        {logs.map((l) => (
          <div key={l.id} className="relative cursor-pointer" onClick={() => onSelect(l)}>
            <span className={`absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--color-card-background)] ${TONE_DOT[levelTone(l.level)]}`} />
            <div className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-background)] p-3 transition-colors hover:border-[var(--color-primary)]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={levelTone(l.level)}>{levelLabel(l.level)}</Badge>
                <Badge variant={serviceTone(l.service)}>{serviceLabel(l.service)}</Badge>
                <span className="text-xs text-[var(--color-muted-foreground)]">{formatTime(l.created_at)}</span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--color-foreground)]">{messageLabel(l.message)}</p>
              {l.context && Object.keys(l.context).length > 0 && (
                <div className="mt-2 border-t border-[var(--color-border)] pt-2">
                  <LogContext message={l.message} context={l.context} />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
