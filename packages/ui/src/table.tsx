'use client';

import type { ReactNode } from 'react';
import { Skeleton } from './skeleton';

export interface Column<T> {
  key: string;
  header: ReactNode;
  /** 可选：自定义渲染单元格 */
  render?: (row: T, index: number) => ReactNode;
  /** 可选：是否可排序 */
  sortable?: boolean;
  /** 可选：列宽 */
  className?: string;
}

interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  /** 可选：行 key 提取函数 */
  rowKey?: (row: T, index: number) => string;
  rowClassName?: (row: T) => string;
  /** 可选：当前排序 key */
  sortKey?: string;
  /** 可选：排序方向 */
  sortDir?: 'asc' | 'desc';
  /** 可选：排序回调 */
  onSort?: (key: string) => void;
  /** 可选：空状态 */
  emptyText?: string;
  /** 可选：加载态（骨架行，优先于空状态渲染） */
  loading?: boolean;
  /** 可选：加载骨架行数，默认 6 */
  skeletonRows?: number;
  /** 可选：行点击 */
  onRowClick?: (row: T, index: number) => void;
  className?: string;
}

export function Table<T>({
  columns,
  data,
  rowKey = (_row, i) => String(i),
  rowClassName,
  sortKey,
  sortDir,
  onSort,
  emptyText = '暂无数据',
  loading = false,
  skeletonRows = 6,
  onRowClick,
  className = '',
}: TableProps<T>) {
  if (loading) {
    return (
      <div
        className={`overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-4 ${className}`}
        aria-busy="true"
      >
        {Array.from({ length: skeletonRows }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-6 border-b border-[var(--color-border)] py-4 last:border-b-0"
          >
            <Skeleton variant="text" width="28%" />
            <Skeleton variant="text" width="18%" className="hidden sm:block" />
            <Skeleton variant="text" width="14%" className="hidden md:block" />
            <Skeleton variant="text" width="2.5rem" className="ml-auto" />
          </div>
        ))}
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-8 text-center text-sm text-[var(--color-muted-foreground)]">
        {emptyText}
      </div>
    );
  }

  return (
    <div className={`overflow-x-auto rounded-[var(--radius)] border border-[var(--color-border)] ${className}`}>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-[var(--color-border)] bg-[var(--color-card-background)]">
          <tr>
            {columns.map((col) => (
              <Th
                key={col.key}
                sortable={col.sortable}
                active={sortKey === col.key}
                dir={sortDir}
                onClick={() => col.sortable && onSort?.(col.key)}
                className={col.className}
              >
                {col.header}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border)] bg-[var(--color-card-background)]">
          {data.map((row, i) => (
            <tr
              key={rowKey(row, i)}
              className={`transition-colors ${rowClassName?.(row) ?? ''} ${onRowClick ? 'cursor-pointer hover:bg-[var(--color-border)]' : ''}`}
              onClick={() => onRowClick?.(row, i)}
            >
              {columns.map((col) => (
                <td key={col.key} className={`px-4 py-3 text-[var(--color-foreground)] ${col.className ?? ''}`}>
                  {col.render ? col.render(row, i) : String((row as Record<string, unknown>)[col.key] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Th({
  children,
  sortable,
  active,
  dir,
  onClick,
  className = '',
}: {
  children: ReactNode;
  sortable?: boolean;
  active?: boolean;
  dir?: 'asc' | 'desc';
  onClick?: () => void;
  className?: string;
}) {
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (sortable && onClick && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onClick();
    }
  };
  return (
    <th
      scope="col"
      aria-sort={sortable ? (active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
      role={sortable ? 'button' : undefined}
      tabIndex={sortable ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={`px-4 py-3 font-semibold text-[var(--color-foreground)] ${sortable ? 'cursor-pointer select-none hover:bg-[var(--color-border)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-primary)]' : ''} ${className}`}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        {sortable && active && (
          <span aria-hidden className="text-xs">{dir === 'asc' ? '↑' : '↓'}</span>
        )}
        {sortable && !active && (
          <span aria-hidden className="text-xs text-[var(--color-muted-foreground)]">↕</span>
        )}
      </span>
    </th>
  );
}