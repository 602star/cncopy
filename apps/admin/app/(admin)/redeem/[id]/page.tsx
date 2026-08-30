'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, Badge, Button, Select, showToast, ToastContainer } from '@cncopy/ui';
import { apiGet, apiPatch, apiPost } from '@/lib/api-client';

interface CodeItem {
  id: number;
  code_prefix: string;
  max_uses: number | null;
  used_count: number;
  valid_from: string;
  expires_at: string | null;
  scope_type: string;
  scope_id: number | null;
  scope_label: string;
  scope_name: string | null;
  enabled: boolean;
  site_id: number;
}

interface Batch {
  id: number;
  name: string;
  quantity: number;
  sales_channel: string | null;
  note: string | null;
  created_at: string;
}

export default function RedeemBatchDetail() {
  const params = useParams();
  const router = useRouter();
  const batchId = params.id as string;

  const [batch, setBatch] = useState<Batch | null>(null);
  const [codes, setCodes] = useState<CodeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const data = await apiGet<{ batch: Batch; codes: CodeItem[] }>(`/api/redeem-batches/${batchId}/detail`, { toast: false });
        if (active) {
          setBatch(data.batch);
          setCodes(data.codes ?? []);
        }
      } catch {
        // 错误已 toast。
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [batchId]);

  async function toggleCode(c: CodeItem) {
    try {
      await apiPatch(`/api/redeem-codes/${c.id}`, { enabled: !c.enabled });
      showToast(c.enabled ? '兑换码已禁用' : '兑换码已启用', 'success');
      setCodes((prev) => prev.map((x) => (x.id === c.id ? { ...x, enabled: !x.enabled } : x)));
    } catch {
      // 错误已 toast。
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
      const pageIds = filteredCodes.map((c) => c.id);
      const allSelected = pageIds.length > 0 && pageIds.every((id) => prev.has(id));
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function bulkSetEnabled(enabled: boolean) {
    if (selected.size === 0) return;
    setBulkLoading(true);
    try {
      await apiPost('/api/redeem-codes/batch-status', { ids: Array.from(selected), enabled });
      showToast(`已${enabled ? '启用' : '禁用'} ${selected.size} 个兑换码`, 'success');
      setCodes((prev) => prev.map((x) => (selected.has(x.id) ? { ...x, enabled } : x)));
      setSelected(new Set());
    } catch {
      // 错误已 toast。
    } finally {
      setBulkLoading(false);
    }
  }

  function exportCsv() {
    window.open(`/api/redeem-batches/${batchId}/export`, '_blank');
  }

  const filteredCodes = (() => {
    let list = codes;
    if (statusFilter === 'active') list = list.filter((c) => c.enabled);
    else if (statusFilter === 'disabled') list = list.filter((c) => !c.enabled);
    else if (statusFilter === 'exhausted') list = list.filter((c) => c.max_uses !== null && c.used_count >= c.max_uses);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((c) => c.code_prefix.toLowerCase().includes(q));
    return list;
  })();

  const scopeStats = (() => {
    const map = new Map<string, { label: string; count: number; used: number }>();
    for (const c of codes) {
      const key = c.scope_name ?? '不限';
      const entry = map.get(key) ?? { label: c.scope_label, count: 0, used: 0 };
      entry.count++;
      entry.used += c.used_count;
      map.set(key, entry);
    }
    return Array.from(map.entries());
  })();

  const totalUsed = codes.reduce((s, c) => s + c.used_count, 0);
  const totalMax = codes.reduce((s, c) => s + (c.max_uses ?? 0), 0);
  const activeCount = codes.filter((c) => c.enabled).length;
  const exhaustedCount = codes.filter(
    (c) => c.max_uses !== null && c.used_count >= c.max_uses,
  ).length;

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Button
              onClick={() => router.push('/redeem')}
              className="bg-gray-100 text-xs text-gray-600 hover:bg-gray-200"
            >
              ← 返回
            </Button>
            <h1 className="text-2xl font-bold text-gray-900">
              {batch?.name ?? '批次详情'}
            </h1>
          </div>
          <p className="mt-1 text-sm text-gray-500">
            批次 #{batchId} · 兑换码 scope 详情
          </p>
        </div>
        <Button variant="secondary" onClick={exportCsv}>导出 CSV</Button>
      </div>

      {loading ? (
        <Card>
          <p className="py-8 text-center text-gray-500">加载中…</p>
        </Card>
      ) : !batch ? (
        <Card>
          <p className="py-8 text-center text-gray-500">批次不存在</p>
        </Card>
      ) : (
        <>
          {/* 批次概览 */}
          <div className="mb-6 grid gap-4 sm:grid-cols-5">
            <Card>
              <p className="text-sm text-gray-500">码总数</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">
                {batch.quantity}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">已使用</p>
              <p className="mt-1 text-2xl font-bold text-blue-600">
                {totalUsed}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">可用总量</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">
                {totalMax || '∞'}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">活跃码</p>
              <p className="mt-1 text-2xl font-bold text-green-600">
                {activeCount}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-gray-500">已耗尽</p>
              <p className="mt-1 text-2xl font-bold text-orange-600">
                {exhaustedCount}
              </p>
            </Card>
          </div>

          {/* Scope 分布 */}
          {scopeStats.length > 0 && (
            <Card className="mb-6">
              <h3 className="mb-3 text-sm font-semibold text-gray-700">
                Scope 分布
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {scopeStats.map(([name, stat]) => (
                  <div
                    key={name}
                    className="flex items-center justify-between rounded border border-gray-200 px-3 py-2"
                  >
                    <div>
                      <Badge variant="info">{stat.label}</Badge>
                      <span className="ml-2 text-sm font-medium text-gray-700">
                        {name}
                      </span>
                    </div>
                    <span className="text-sm text-gray-500">
                      {stat.count} 码 · 已用 {stat.used}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* 码列表 */}
          <Card>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h3 className="text-sm font-semibold text-gray-700">
                兑换码列表 ({filteredCodes.length}/{codes.length})
              </h3>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索前缀"
                className="w-48 rounded-md border border-gray-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={[
                  { value: 'all', label: '全部状态' },
                  { value: 'active', label: '活跃' },
                  { value: 'exhausted', label: '已耗尽' },
                  { value: 'disabled', label: '已禁用' },
                ]}
              />
              {selected.size > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-blue-700">已选 {selected.size}</span>
                  <Button size="sm" variant="secondary" onClick={() => void bulkSetEnabled(true)} loading={bulkLoading}>批量启用</Button>
                  <Button size="sm" variant="danger" onClick={() => void bulkSetEnabled(false)} loading={bulkLoading}>批量禁用</Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>清除</Button>
                </div>
              )}
            </div>
            {filteredCodes.length === 0 ? (
              <p className="py-4 text-center text-sm text-gray-500">
                无匹配的兑换码
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 text-left">
                      <th className="pb-2 pr-3 font-medium text-gray-500">
                        <input
                          type="checkbox"
                          checked={filteredCodes.length > 0 && filteredCodes.every((c) => selected.has(c.id))}
                          onChange={toggleSelectPage}
                          aria-label="全选本页"
                        />
                      </th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">#</th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">
                        前缀
                      </th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">
                        使用
                      </th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">
                        Scope 类型
                      </th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">
                        Scope 目标
                      </th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">
                        有效期
                      </th>
                      <th className="pb-2 pr-3 font-medium text-gray-500">状态</th>
                      <th className="pb-2 font-medium text-gray-500">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCodes.map((c) => (
                      <tr
                        key={c.id}
                        className="border-b border-gray-100 last:border-0"
                      >
                        <td className="py-2 pr-3">
                          <input
                            type="checkbox"
                            checked={selected.has(c.id)}
                            onChange={() => toggleSelect(c.id)}
                            aria-label={`选择兑换码 ${c.id}`}
                          />
                        </td>
                        <td className="py-2 pr-3 text-gray-500">{c.id}</td>
                        <td className="py-2 pr-3">
                          <code className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700">
                            {c.code_prefix}
                          </code>
                        </td>
                        <td className="py-2 pr-3 text-gray-700">
                          {c.used_count}
                          {c.max_uses ? `/${c.max_uses}` : ''}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant="info">{c.scope_label}</Badge>
                        </td>
                        <td className="py-2 pr-3">
                          {c.scope_name ? (
                            <span className="font-mono text-xs text-gray-700">
                              {c.scope_name}
                            </span>
                          ) : (
                            <span className="text-gray-400">不限</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs text-gray-500">
                          {c.valid_from
                            ? new Date(c.valid_from).toLocaleDateString(
                                'zh-CN',
                              )
                            : '—'}
                          {' ~ '}
                          {c.expires_at
                            ? new Date(c.expires_at).toLocaleDateString(
                                'zh-CN',
                              )
                            : '永久'}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge
                            variant={
                              c.enabled
                                ? c.max_uses !== null &&
                                  c.used_count >= c.max_uses
                                  ? 'warning'
                                  : 'success'
                                : 'danger'
                            }
                          >
                            {c.enabled
                              ? c.max_uses !== null &&
                                c.used_count >= c.max_uses
                                ? '已耗尽'
                                : '活跃'
                              : '已禁用'}
                          </Badge>
                        </td>
                        <td className="py-2">
                          <Button
                            size="sm"
                            variant={c.enabled ? 'outline' : 'secondary'}
                            onClick={() => void toggleCode(c)}
                          >
                            {c.enabled ? '禁用' : '启用'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
      <ToastContainer />
    </div>
  );
}