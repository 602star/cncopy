'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ALL_COMMANDS } from '../_nav';
import { Kbd } from './Kbd';

/**
 * ⌘K / Ctrl+K 命令面板：快速跳转到后台任意模块。
 * - 打开后焦点进入输入框，实时过滤；
 * - ↑ / ↓ 移动高亮，Enter 跳转，Esc 关闭；
 * - 点击遮罩关闭。
 */
export function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_COMMANDS;
    return ALL_COMMANDS.filter(
      (c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q),
    );
  }, [query]);

  // 全局快捷键监听。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
        setQuery('');
        setActiveIndex(0);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // 打开时聚焦输入框。
  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // 滚动保持高亮项可见。
  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // 路由变化时关闭（从结果跳转后）。
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const go = useCallback(
    (href: string) => {
      close();
      router.push(href);
    },
    [close, router],
  );

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[activeIndex];
      if (target) go(target.href);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-[var(--color-overlay)] p-4 pt-[15vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-[var(--color-border)] px-4">
          <svg
            className="h-5 w-5 text-[var(--color-muted-foreground)]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
            />
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="搜索模块或命令…"
            role="combobox"
            aria-expanded={open}
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={results.length > 0 ? `command-option-${activeIndex}` : undefined}
            className="w-full bg-transparent py-4 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
          />
          <Kbd>Esc</Kbd>
        </div>

        <div
          ref={listRef}
          id="command-palette-listbox"
          className="max-h-80 overflow-y-auto py-2"
          role="listbox"
        >
          {results.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-[var(--color-muted-foreground)]">
              未找到匹配的模块
            </p>
          ) : (
            results.map((c, i) => (
              <button
                key={c.href}
                id={`command-option-${i}`}
                data-index={i}
                onClick={() => go(c.href)}
                onMouseEnter={() => setActiveIndex(i)}
                role="option"
                aria-selected={i === activeIndex}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors ${
                  i === activeIndex
                    ? 'bg-[var(--color-info-soft)] text-[var(--color-primary)]'
                    : 'text-[var(--color-foreground)] hover:bg-[var(--color-border)]'
                }`}
              >
                <c.icon className="h-4 w-4 shrink-0" />
                <span className="flex-1 font-medium">{c.label}</span>
                <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                  {c.group}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-[var(--color-border)] px-4 py-2 text-xs text-[var(--color-muted-foreground)]">
          <span>
            <Kbd>↑↓</Kbd> 选择
          </span>
          <span>
            <Kbd>Enter</Kbd> 跳转
          </span>
          <span className="ml-auto">
            <Kbd>⌘K</Kbd> 打开/关闭
          </span>
        </div>
      </div>
    </div>
  );
}
