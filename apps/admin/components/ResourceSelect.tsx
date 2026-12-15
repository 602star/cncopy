'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, Button, Pagination } from '@cncopy/ui';
import { useProjectTable } from '@/app/(admin)/_components/ProjectClassification';
import { SearchIcon } from '@/app/(admin)/_components/icons';
import type { ResourceOption } from '@/lib/use-site-directory';

interface Props {
  kind: '项目' | '站点' | '版本';
  options: ResourceOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  error?: string;
  disabled?: boolean;
  required?: boolean;
}

export function ResourceSelect({
  kind,
  options,
  value,
  onChange,
  label,
  ariaLabel,
  placeholder,
  error,
  disabled,
  required,
}: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const name = ariaLabel ?? label ?? kind;
  return (
    <div className="min-w-0 max-w-full">
      {label && (
        <label htmlFor={id} className="mb-2 block text-sm font-medium">
          {label}
        </label>
      )}
      <div className="flex min-w-0 items-stretch">
        <select
          id={id}
          aria-label={name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          required={required}
          aria-invalid={!!error}
          className={`min-w-0 flex-1 truncate rounded-l-[var(--radius)] border bg-[var(--color-background)] px-3 py-2.5 text-sm focus:border-[var(--color-primary)] ${error ? 'border-[var(--color-danger)]' : 'border-[var(--color-border)]'} ${label ? 'w-full' : 'w-48 max-w-60'}`}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
              {o.project?.group_name && ' · ' + o.project.group_name}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label={`搜索${name.replace(/^筛选/, '')}`}
          aria-haspopup="dialog"
          title="按分组、标签或关键词查找"
          className="flex shrink-0 items-center gap-1 rounded-r-[var(--radius)] border border-l-0 border-[var(--color-border)] bg-[var(--color-card-background)] px-3 text-sm text-[var(--color-primary)] hover:bg-[var(--color-info-soft)] disabled:opacity-50"
          disabled={disabled || !options.length}
          onClick={() => setOpen(true)}
        >
          <SearchIcon className="h-4 w-4" />
          查找
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-[var(--color-danger)]">{error}</p>}
      {open &&
        !disabled &&
        createPortal(
          <ResourceDialog
            kind={kind}
            options={options}
            value={value}
            onChange={onChange}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </div>
  );
}

// 使用原生模态层，避免被父表单裁切。仅在明确选中一行后才回写 ID。
function ResourceDialog({
  kind,
  options,
  value,
  onChange,
  onClose,
}: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const table = useProjectTable<ResourceOption>(
    {
      data: options,
      pageSize: 8,
      searchText: (o) => [o.label, o.keywords].join(' '),
    },
    (o) => o.project,
  );

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    input.current?.focus();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    results.current?.scrollTo(0, 0);
  }, [table.query, table.page, table.group, table.tag]);

  function choose(option: ResourceOption) {
    if (option.value !== value) onChange(option.value);
    onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-label={`查找${kind}`}
      onCancel={onClose}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
        if (e.target === input.current && e.key === 'Enter' && table.rows[0]) {
          e.preventDefault();
          choose(table.rows[0]);
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const items = Array.from(results.current?.querySelectorAll('button') ?? []);
          const index = items.findIndex((node) => node === e.target);
          if (e.target !== input.current && index < 0) return;
          e.preventDefault();
          if (index <= 0 && e.key === 'ArrowUp') input.current?.focus();
          else items[index + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[min(94vw,42rem)] rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-0 text-[var(--color-foreground)] shadow-xl backdrop:bg-black/40"
    >
      <div className="flex max-h-[88dvh] flex-col">
        <div className="shrink-0 px-5 pt-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">查找{kind}</h2>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              取消
            </Button>
          </div>
          <input
            ref={input}
            type="search"
            aria-label={`搜索${kind}关键词`}
            value={table.query}
            placeholder={
              kind === '站点'
                ? '搜索域名、站点名、项目、分组或标签'
                : kind === '版本'
                  ? '搜索版本号、名称、项目、分组或标签'
                  : '搜索名称、Key、编号、分组或标签'
            }
            className="mb-3 w-full rounded-md border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-sm focus:outline-[var(--color-primary)]"
            onChange={(e) => table.setQuery(e.target.value)}
          />
          {table.filters}
        </div>
        <div
          ref={results}
          className="min-h-0 overflow-y-auto overscroll-contain border-t border-[var(--color-border)]"
        >
          {table.rows.length === 0 && (
            <p className="p-8 text-center text-sm text-[var(--color-muted-foreground)]">
              没有匹配的{kind}，请调整筛选条件
            </p>
          )}
          {table.rows.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => choose(o)}
              aria-pressed={value === o.value}
              className="flex w-full items-center justify-between gap-3 border-b border-[var(--color-border)] px-5 py-3 text-left text-sm hover:bg-[var(--color-info-soft)] focus-visible:bg-[var(--color-info-soft)] focus-visible:outline-none"
            >
              <div className="min-w-0">
                <span className="block break-all font-medium">{o.label}</span>
                {o.project && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 break-all text-xs text-[var(--color-muted-foreground)]">
                    <Badge variant="info">{o.project.group_name ?? '未分组'}</Badge>
                    {o.project.tags.map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </div>
                )}
              </div>
              {value === o.value && (
                <span className="shrink-0 text-xs text-[var(--color-primary)]">已选择</span>
              )}
            </button>
          ))}
        </div>
        {table.totalPages > 1 && (
          <div className="shrink-0 overflow-x-auto py-2">
            <Pagination
              current={table.page}
              total={table.total}
              pageSize={table.pageSize}
              onChange={table.setPage}
            />
          </div>
        )}
      </div>
    </dialog>
  );
}
