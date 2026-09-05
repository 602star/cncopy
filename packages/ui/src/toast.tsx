'use client';

import { useEffect, useState, useCallback } from 'react';

export interface ToastItem {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
}

let toastListeners: Array<(toast: ToastItem) => void> = [];
let toastCounter = 0;

export function showToast(message: string, type: ToastItem['type'] = 'info') {
  const id = `toast-${++toastCounter}`;
  toastListeners.forEach((fn) => fn({ id, message, type }));
  return id;
}

function ToastIcon({ type }: { type: ToastItem['type'] }) {
  const cls = 'h-4 w-4 shrink-0';
  if (type === 'success') {
    return (
      <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  if (type === 'error') {
    return (
      <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4M12 16h.01" />
      </svg>
    );
  }
  return (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </svg>
  );
}

const TOAST_STYLE: Record<ToastItem['type'], string> = {
  success: 'bg-[var(--color-card-background)] text-[var(--color-foreground)] border-l-4 border-l-[var(--color-success)]',
  error: 'bg-[var(--color-card-background)] text-[var(--color-foreground)] border-l-4 border-l-[var(--color-danger)]',
  info: 'bg-[var(--color-card-background)] text-[var(--color-foreground)] border-l-4 border-l-[var(--color-info)]',
};

const TOAST_ICON_COLOR: Record<ToastItem['type'], string> = {
  success: 'text-[var(--color-success)]',
  error: 'text-[var(--color-danger)]',
  info: 'text-[var(--color-info)]',
};

const TOAST_MS = 3200;

interface ToastEntry {
  item: ToastItem;
  leaving: boolean;
}

export function ToastContainer() {
  const [entries, setEntries] = useState<ToastEntry[]>([]);

  const dismiss = useCallback((id: string) => {
    // 先标记退场动画，动画结束后真正移除。
    setEntries((prev) => prev.map((e) => (e.item.id === id ? { ...e, leaving: true } : e)));
    setTimeout(() => {
      setEntries((prev) => prev.filter((e) => e.item.id !== id));
    }, 200);
  }, []);

  const addToast = useCallback(
    (toast: ToastItem) => {
      setEntries((prev) => [...prev, { item: toast, leaving: false }]);
      setTimeout(() => dismiss(toast.id), TOAST_MS);
    },
    [dismiss],
  );

  useEffect(() => {
    toastListeners.push(addToast);
    return () => {
      toastListeners = toastListeners.filter((fn) => fn !== addToast);
    };
  }, [addToast]);

  if (entries.length === 0) return null;

  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex flex-col items-end gap-2">
      {entries.map(({ item, leaving }) => (
        <div
          key={item.id}
          className={`flex w-72 items-start gap-2.5 rounded-[var(--radius)] border border-[var(--color-border)] px-4 py-3 text-sm font-medium shadow-lg transition-all duration-200 ${TOAST_STYLE[item.type]} ${
            leaving ? 'translate-x-2 opacity-0' : 'animate-toast-in'
          }`}
        >
          <span className={`mt-0.5 ${TOAST_ICON_COLOR[item.type]}`}>
            <ToastIcon type={item.type} />
          </span>
          <span className="min-w-0 break-words">{item.message}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => dismiss(item.id)}
            className="ml-auto mt-0.5 shrink-0 rounded p-0.5 text-[var(--color-muted-foreground)] transition-colors hover:text-[var(--color-foreground)]"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
