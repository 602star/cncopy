'use client';

/**
 * 客户端列表分页 / 排序 / 搜索 hook。
 *
 * 当前为单机 SQLite、数据量小,列表接口返回全量,前端做分页排序(见计划决策 1)。
 * 提供统一的:
 *  - 关键字搜索(query)
 *  - 列排序(sortKey / sortDir,配合 Table.sortable)
 *  - 分页(page / pageSize,配合 Pagination)
 */

import { useMemo, useState } from 'react';

export interface DataTableOptions<T> {
  data: T[];
  pageSize?: number;
  /** 返回该行用于搜索匹配的文本(内部会 toLowerCase)。 */
  searchText?: (row: T) => string;
  /** 返回该行某列用于排序的值;缺省时该列不可排。 */
  sortValue?: (row: T, key: string) => string | number | null;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
}

export interface DataTableResult<T> {
  rows: T[];
  filtered: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: string;
  setQuery: (q: string) => void;
  sortKey: string | null;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  setPage: (page: number) => void;
  reset: () => void;
}

export function useDataTable<T>({
  data,
  pageSize = 10,
  searchText,
  sortValue,
  initialSort,
}: DataTableOptions<T>): DataTableResult<T> {
  const [query, setQueryState] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(initialSort?.key ?? null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialSort?.dir ?? 'asc');
  const [page, setPageState] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = data;
    if (q && searchText) {
      rows = rows.filter((r) => searchText(r).toLowerCase().includes(q));
    }
    if (sortKey && sortValue) {
      const dir = sortDir === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const av = sortValue(a, sortKey);
        const bv = sortValue(b, sortKey);
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (typeof av === 'number' && typeof bv === 'number') {
          return (av - bv) * dir;
        }
        return String(av).localeCompare(String(bv), 'zh-CN') * dir;
      });
    }
    return rows;
  }, [data, query, sortKey, sortDir, searchText, sortValue]);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const rows = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage, pageSize],
  );

  function setQuery(q: string) {
    setQueryState(q);
    setPageState(1);
  }

  function onSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPageState(1);
  }

  function setPage(p: number) {
    setPageState(Math.max(1, Math.min(p, totalPages)));
  }

  function reset() {
    setQueryState('');
    setSortKey(initialSort?.key ?? null);
    setSortDir(initialSort?.dir ?? 'asc');
    setPageState(1);
  }

  return {
    rows,
    filtered,
    total,
    page: safePage,
    pageSize,
    totalPages,
    query,
    setQuery,
    sortKey,
    sortDir,
    onSort,
    setPage,
    reset,
  };
}
