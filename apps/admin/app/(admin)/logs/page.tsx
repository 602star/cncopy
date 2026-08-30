'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, Input, Modal, Select, showToast } from '@cncopy/ui';
import { apiDelete, apiGet } from '@/lib/api-client';

interface SystemLog {
  id: number;
  level: string;
  service: string;
  message: string;
  context: Record<string, unknown> | null;
  created_at: string;
}

const LEVEL_OPTIONS = [
  { value: '', label: '全部级别' },
  { value: 'debug', label: 'debug' },
  { value: 'info', label: 'info' },
  { value: 'warn', label: 'warn' },
  { value: 'error', label: 'error' },
];

const LEVEL_VARIANT: Record<string, 'default' | 'success' | 'warning' | 'danger' | 'info'> = {
  debug: 'default',
  info: 'info',
  warn: 'warning',
  error: 'danger',
};

const SERVICE_OPTIONS = [
  { value: '', label: '全部服务' },
  { value: 'admin', label: 'admin' },
  { value: 'web', label: 'web' },
  { value: 'github-sync', label: 'github-sync' },
  { value: 'maintenance', label: 'maintenance' },
];

const PAGE_SIZE = 100;
const AUTO_REFRESH_MS = 5000;

function prettyJson(v: Record<string, unknown> | null): string {
  if (v == null) return '(无上下文)';
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

export default function LogsPage() {
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [level, setLevel] = useState('');
  const [service, setService] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selected, setSelected] = useState<SystemLog | null>(null);
  const [pruning, setPruning] = useState(false);

  // 用 ref 保存筛选，避免 load 依赖抖动。
  const filtersRef = useRef({ level, service, query });
  filtersRef.current = { level, service, query };

  const load = useCallback(async (reset: boolean) => {
    if (reset) setLoading(true);
    try {
      const { level: lv, service: sv, query: q } = filtersRef.current;
      const params = new URLSearchParams();
      params.set('limit', String(PAGE_SIZE));
      if (!reset && nextBefore !== null) params.set('before', String(nextBefore));
      if (lv) params.set('level', lv);
      if (sv) params.set('service', sv);
      if (q.trim()) params.set('query', q.trim());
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
  }, [nextBefore]);

  useEffect(() => {
    void load(true);
  }, [level, service, query]);

  // 自动刷新：仅刷新第一页，避免翻页状态错乱。
  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(() => {
      void load(true);
    }, AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [autoRefresh, level, service, query]);

  function onFilterSubmit(e: React.FormEvent) {
    e.preventDefault();
    // level/service/query 变化已触发 useEffect 重新加载。
  }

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

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">运行日志</h1>
          <p className="mt-1 text-sm text-gray-500">系统与服务运行事件（同步、维护、备份、健康检查等）</p>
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

      <form onSubmit={onFilterSubmit} className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索 message 关键字"
          className="w-56"
        />
        <Select value={level} onChange={(e) => setLevel(e.target.value)} options={LEVEL_OPTIONS} />
        <Select value={service} onChange={(e) => setService(e.target.value)} options={SERVICE_OPTIONS} />
        <Button type="submit" variant="secondary">筛选</Button>
        <span className="text-sm text-gray-500">{logs.length} 条</span>
      </form>

      <Card>
        {loading ? (
          <p className="py-8 text-center text-gray-500">加载中…</p>
        ) : logs.length === 0 ? (
          <p className="py-8 text-center text-gray-500">暂无运行日志</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200">
                <tr>
                  <th className="pb-2 pr-4 font-medium text-gray-500">时间</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">级别</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">服务</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">消息</th>
                  <th className="pb-2 font-medium text-gray-500">详情</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-b border-gray-100 last:border-0">
                    <td className="py-2 pr-4 text-xs text-gray-500">
                      {l.created_at ? new Date(l.created_at).toLocaleString('zh-CN') : '—'}
                    </td>
                    <td className="py-2 pr-4">
                      <Badge variant={LEVEL_VARIANT[l.level] ?? 'default'}>{l.level}</Badge>
                    </td>
                    <td className="py-2 pr-4">
                      <code className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700">{l.service}</code>
                    </td>
                    <td className="py-2 pr-4 text-gray-800">{l.message}</td>
                    <td className="py-2">
                      <Button size="sm" variant="secondary" onClick={() => setSelected(l)}>查看</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextBefore !== null && (
          <div className="mt-4 flex justify-center">
            <Button variant="secondary" size="sm" loading={loadingMore} onClick={loadMore}>
              加载更多
            </Button>
          </div>
        )}
      </Card>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={`日志详情 #${selected?.id ?? ''}`} size="xl">
        {selected && (
          <div className="space-y-4">
            <div className="text-sm">
              <p><span className="text-gray-500">时间:</span> {selected.created_at ? new Date(selected.created_at).toLocaleString('zh-CN') : '—'}</p>
              <p className="mt-1"><span className="text-gray-500">级别:</span> <Badge variant={LEVEL_VARIANT[selected.level] ?? 'default'}>{selected.level}</Badge></p>
              <p className="mt-1"><span className="text-gray-500">服务:</span> <code className="text-gray-800">{selected.service}</code></p>
              <p className="mt-1"><span className="text-gray-500">消息:</span> {selected.message}</p>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-gray-500">上下文 (context)</p>
              <pre className="max-h-80 overflow-auto rounded-md bg-gray-50 p-3 text-xs text-gray-700">{prettyJson(selected.context)}</pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
