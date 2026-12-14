'use client';

import { useState } from 'react';
import { Card, Pagination } from '@cncopy/ui';
import type { readStats } from '@/lib/stats';

import { metrics, type Metric } from '@/lib/site-ranking';

const PAGE_SIZE = 10;

export default function SiteRanking({
  rows,
  metric,
  setMetric,
  onSelect,
  formatBytes,
}: {
  metric: Metric;
  setMetric: (metric: Metric) => void;
  rows: ReturnType<typeof readStats>['siteRanking'];
  onSelect: (siteId: string) => void;
  formatBytes: (value: number) => string;
}) {
  const [page, setPage] = useState(1);
  const offset = (page - 1) * PAGE_SIZE;
  return (
    <Card className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-[var(--color-muted-foreground)]">站点运营排行</h2>
        <label className="flex items-center gap-2 text-xs">
          排序指标
          <select
            className="rounded border border-[var(--color-border)] bg-[var(--color-background)] px-2 py-1.5"
            value={metric}
            onChange={(e) => {
              setMetric(e.target.value as Metric);
              setPage(1);
            }}
          >
            {metrics.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-sm">
          <thead className="text-xs text-[var(--color-muted-foreground)]">
            <tr>
              <th scope="col" className="text-left">
                排名
              </th>
              <th scope="col" className="px-4 text-left">
                站点
              </th>
              {metrics.map(([key, label]) => (
                <th
                  scope="col"
                  key={key}
                  aria-sort={metric === key ? 'descending' : undefined}
                  className={`px-3 py-2 ${metric === key ? 'text-[var(--color-primary)]' : ''}`}
                >
                  {label}
                  {metric === key ? ' ↓' : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(offset, offset + PAGE_SIZE).map((row, i) => (
              <tr key={row.siteId} className="border-t border-[var(--color-border)] tabular-nums">
                <td className="py-3 text-left">{offset + i + 1}</td>
                <th scope="row" className="px-4 py-3 text-left font-medium">
                  <button
                    className="text-[var(--color-primary)] hover:underline"
                    onClick={() => onSelect(String(row.siteId))}
                  >
                    {row.domain}
                  </button>
                  {(row.brandName || row.nameZh) && (
                    <div className="text-xs font-normal text-[var(--color-muted-foreground)]">
                      {row.brandName || row.nameZh}
                    </div>
                  )}
                </th>
                {metrics.map(([key]) => (
                  <td key={key} className={`px-3 ${metric === key ? 'font-semibold' : ''}`}>
                    {key === 'bytesSent'
                      ? formatBytes(row.bytesSent)
                      : key === 'successRate'
                        ? row.successRate === null
                          ? '—'
                          : (row.successRate * 100).toFixed(1) + '%'
                        : row[key].toLocaleString('zh-CN')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="py-4 text-center text-sm">暂无站点</p>}
      <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
        点击域名查看单站数据。成功率按直链请求计算，无请求时显示“—”。
      </p>
      {rows.length > PAGE_SIZE && (
        <Pagination
          current={page}
          total={rows.length}
          pageSize={PAGE_SIZE}
          onChange={setPage}
          className="mt-3"
        />
      )}
    </Card>
  );
}
