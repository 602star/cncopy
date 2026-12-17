'use client';

import BindingAction from '../BindingAction';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, Badge, Button, Pagination, Select, Table, showToast } from '@cncopy/ui';
import { apiGet, apiPatch, apiPost } from '@/lib/api-client';
import { PageHeader } from '../../_components/PageHeader';

interface CodeItem {
  id: number;
  code_prefix: string;member_id:number|null;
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
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkLoading, setBulkLoading] = useState(false);

  const PAGE_SIZE = 20;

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
      const pageIds = pagedCodes.map((c) => c.id);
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

  // 分页:避免大批次(最多 5000 码)一次性全量渲染。
  const totalPages = Math.max(1, Math.ceil(filteredCodes.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedCodes = filteredCodes.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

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
  const totalMax = codes.some(c => c.max_uses === null) ? null : codes.reduce((s, c) => s + (c.max_uses ?? 0), 0);
  const activeCount = codes.filter((c) => c.enabled).length;
  const exhaustedCount = codes.filter(
    (c) => c.max_uses !== null && c.used_count >= c.max_uses,
  ).length;

  return (
    <div className="animate-fade-in">
      <PageHeader
        title={batch?.name ?? '批次详情'}
        description={`批次 #${batchId} · 兑换码适用范围`}
        back={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => router.push('/redeem')}
          >
            ← 返回
          </Button>
        }
        actions={<Button variant="secondary" onClick={exportCsv}>导出 CSV</Button>}
      />

      {loading ? (
        <Card><Table columns={[]} data={[]} loading /></Card>
      ) : !batch ? (
        <Card>
          <p className="py-8 text-center text-[var(--color-muted-foreground)]">批次不存在</p>
        </Card>
      ) : (
        <>
          {/* 批次概览 */}
          <div className="mb-6 grid gap-4 sm:grid-cols-5">
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">码总数</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">
                {batch.quantity}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">已兑换次数</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-primary)]">
                {totalUsed}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">总兑换次数</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">
                {totalMax ?? '不限'}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">活跃码</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-success)]">
                {activeCount}
              </p>
            </Card>
            <Card>
              <p className="text-sm text-[var(--color-muted-foreground)]">已耗尽</p>
              <p className="mt-1 text-2xl font-bold text-[var(--color-warning)]">
                {exhaustedCount}
              </p>
            </Card>
          </div>

          {/* 适用范围分布 */}
          {scopeStats.length > 0 && (
            <Card className="mb-6">
              <h3 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">
                适用范围分布
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {scopeStats.map(([name, stat]) => (
                  <div
                    key={name}
                    className="flex items-center justify-between rounded border border-[var(--color-border)] px-3 py-2"
                  >
                    <div>
                      <Badge variant="info">{stat.label}</Badge>
                      <span className="ml-2 text-sm font-medium text-[var(--color-muted-foreground)]">
                        {name}
                      </span>
                    </div>
                    <span className="text-sm text-[var(--color-muted-foreground)]">
                      {stat.count} 张 · 已兑换 {stat.used} 次
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* 码列表 */}
          <Card>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h3 className="text-sm font-semibold text-[var(--color-muted-foreground)]">
                兑换码列表 ({filteredCodes.length}/{codes.length})
              </h3>
              <input
                value={query}
                onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                placeholder="搜索前缀"
                className="w-48 rounded-md border border-[var(--color-border)] px-3 py-1.5 text-sm focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
              />
              <Select
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                options={[
                  { value: 'all', label: '全部状态' },
                  { value: 'active', label: '活跃' },
                  { value: 'exhausted', label: '已耗尽' },
                  { value: 'disabled', label: '已禁用' },
                ]}
              />
              {selected.size > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-[var(--color-primary)]">已选 {selected.size}</span>
                  <Button size="sm" variant="secondary" onClick={() => void bulkSetEnabled(true)} loading={bulkLoading}>批量启用</Button>
                  <Button size="sm" variant="danger" onClick={() => void bulkSetEnabled(false)} loading={bulkLoading}>批量禁用</Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>清除</Button>
                </div>
              )}
            </div>
            {filteredCodes.length === 0 ? (
              <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">
                无匹配的兑换码
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] text-left">
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">
                        <input
                          type="checkbox"
                          checked={pagedCodes.length > 0 && pagedCodes.every((c) => selected.has(c.id))}
                          onChange={toggleSelectPage}
                          aria-label="全选本页"
                        />
                      </th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">#</th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">
                        前缀
                      </th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">
                        使用
                      </th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">
                        范围类型
                      </th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">
                        适用对象
                      </th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">
                        有效期
                      </th>
                      <th className="pb-2 pr-3 font-medium text-[var(--color-muted-foreground)]">状态</th>
                      <th className="pb-2 font-medium text-[var(--color-muted-foreground)]">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedCodes.map((c) => (
                      <tr
                        key={c.id}
                        className="border-b border-[var(--color-border)] last:border-0"
                      >
                        <td className="py-2 pr-3">
                          <input
                            type="checkbox"
                            checked={selected.has(c.id)}
                            onChange={() => toggleSelect(c.id)}
                            aria-label={`选择兑换码 ${c.id}`}
                          />
                        </td>
                        <td className="py-2 pr-3 text-[var(--color-muted-foreground)]">{c.id}</td>
                        <td className="py-2 pr-3">
                          <code className="rounded bg-[var(--color-background)] px-1.5 py-0.5 text-xs text-[var(--color-muted-foreground)]">
                            {c.code_prefix}
                          </code>
                        </td>
                        <td className="py-2 pr-3 text-[var(--color-muted-foreground)]">
                          {c.used_count}
                          {c.max_uses ? `/${c.max_uses}` : ''}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant="info">{c.scope_label}</Badge>
                        </td>
                        <td className="py-2 pr-3">
                          {c.scope_name ? (
                            <span className="font-mono text-xs text-[var(--color-muted-foreground)]">
                              {c.scope_name}
                            </span>
                          ) : (
                            <span className="text-[var(--color-muted-foreground)]">不限</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-xs text-[var(--color-muted-foreground)]">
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
                          <BindingAction code={c} change={member_id=>setCodes(rows=>rows.map(row=>row.id===c.id?{...row,member_id}:row))}/>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {filteredCodes.length > PAGE_SIZE && (
              <div className="mt-4">
                <Pagination current={safePage} total={filteredCodes.length} pageSize={PAGE_SIZE} onChange={setPage} />
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}