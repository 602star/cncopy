'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Input, Modal, Select } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';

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

const ENTITY_OPTIONS = [
  { value: '', label: '全部实体' },
  { value: 'project', label: '项目' },
  { value: 'site', label: '站点' },
  { value: 'host', label: '域名' },
  { value: 'release', label: '发布' },
  { value: 'redeem_batch', label: '兑换码批次' },
  { value: 'redeem_code', label: '兑换码' },
  { value: 'ad_campaign', label: '广告活动' },
  { value: 'ad_placement', label: '广告投放' },
  { value: 'asset_distribution', label: '分发渠道' },
  { value: 'gateway_node', label: '网关节点' },
];

const PAGE_SIZE = 20;

function prettyJson(v: Record<string, unknown> | null): string {
  if (v == null) return '(空)';
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

export default function AuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<AuditLog | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('pageSize', String(PAGE_SIZE));
      if (action.trim()) params.set('action', action.trim());
      if (entityType) params.set('entity_type', entityType);
      const data = await apiGet<{ logs: AuditLog[]; total: number }>(`/api/audit?${params.toString()}`, { toast: false });
      setLogs(data.logs ?? []);
      setTotal(data.total ?? 0);
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }, [page, action, entityType]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function onFilterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">审计日志</h1>
        <p className="mt-1 text-sm text-gray-500">后台所有变更操作记录(只读)</p>
      </div>

      <form onSubmit={onFilterSubmit} className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="操作(如 project.create)"
          className="w-56"
        />
        <Select
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          options={ENTITY_OPTIONS}
        />
        <Button type="submit" variant="secondary">筛选</Button>
        <span className="text-sm text-gray-500">共 {total} 条</span>
      </form>

      <Card>
        {loading ? (
          <p className="py-8 text-center text-gray-500">加载中…</p>
        ) : logs.length === 0 ? (
          <p className="py-8 text-center text-gray-500">暂无审计记录</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200">
                <tr>
                  <th className="pb-2 pr-4 font-medium text-gray-500">时间</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">操作</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">实体</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">实体 ID</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">IP Hash</th>
                  <th className="pb-2 font-medium text-gray-500">详情</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id} className="border-b border-gray-100 last:border-0">
                    <td className="py-2 pr-4 text-xs text-gray-500">
                      {l.created_at ? new Date(l.created_at).toLocaleString('zh-CN') : '—'}
                    </td>
                    <td className="py-2 pr-4"><code className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700">{l.action}</code></td>
                    <td className="py-2 pr-4"><Badge variant="default">{l.entity_type}</Badge></td>
                    <td className="py-2 pr-4 text-gray-600">{l.entity_id ?? '—'}</td>
                    <td className="py-2 pr-4 font-mono text-xs text-gray-500">{l.ip_hash ? `${l.ip_hash.slice(0, 10)}…` : '—'}</td>
                    <td className="py-2">
                      <Button size="sm" variant="secondary" onClick={() => setSelected(l)}>查看</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-center gap-1">
            <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} className="rounded-md px-3 py-1.5 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-30">‹</button>
            <span className="px-2 text-sm text-gray-600">{page} / {totalPages}</span>
            <button onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page >= totalPages} className="rounded-md px-3 py-1.5 text-sm text-gray-500 hover:bg-gray-100 disabled:opacity-30">›</button>
          </div>
        )}
      </Card>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={`审计详情 #${selected?.id ?? ''}`} size="xl">
        {selected && (
          <div className="space-y-4">
            <div className="text-sm">
              <p><span className="text-gray-500">操作:</span> <code className="text-gray-800">{selected.action}</code></p>
              <p><span className="text-gray-500">实体:</span> {selected.entity_type} #{selected.entity_id ?? '—'}</p>
              <p><span className="text-gray-500">时间:</span> {selected.created_at ? new Date(selected.created_at).toLocaleString('zh-CN') : '—'}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-medium text-gray-500">变更前 (before)</p>
                <pre className="max-h-72 overflow-auto rounded-md bg-gray-50 p-3 text-xs text-gray-700">{prettyJson(selected.before)}</pre>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-gray-500">变更后 (after)</p>
                <pre className="max-h-72 overflow-auto rounded-md bg-gray-50 p-3 text-xs text-gray-700">{prettyJson(selected.after)}</pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
