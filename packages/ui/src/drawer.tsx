'use client';

import { useEffect, useRef, type ReactNode } from 'react';

type DrawerWidth = 'sm' | 'md' | 'lg' | 'xl';

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** 可选：标题下方的一行说明。 */
  description?: ReactNode;
  children: ReactNode;
  /** 可选：底部操作区（粘底，不随内容滚动）。 */
  footer?: ReactNode;
  /** 宽度预设：sm 384 / md 448 / lg 512 / xl 640。 */
  width?: DrawerWidth;
  footerClassName?: string;
  className?: string;
}

const WIDTH_CLASS: Record<DrawerWidth, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
};

/**
 * 右侧滑入抽屉，用于「快速浏览详情」场景（审计/日志详情等）。
 * 与 Modal 的居中弹层互补：抽屉更贴合「边看列表边看详情」的心智。
 */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'lg',
  footerClassName = 'justify-end',
  className = '',
}: DrawerProps) {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  // 锁住 body 滚动，避免抽屉打开时背景滚动。
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      ref={overlayRef}
      className="animate-overlay-in fixed inset-0 z-50 flex justify-end bg-[var(--color-overlay)]"
      onClick={(e) => {
        if (e.target === overlayRef.current) onClose();
      }}
    >
      <div
        className={`animate-slide-in-right flex h-full w-full flex-col ${WIDTH_CLASS[width]} overflow-hidden border-l border-[var(--color-border)] bg-[var(--color-card-background)] shadow-xl ${className}`}
        role="dialog"
        aria-modal="true"
      >
        {title && (
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--color-border)] px-6 py-4">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold text-[var(--color-foreground)]">{title}</h2>
              {description && (
                <p className="mt-0.5 text-sm text-[var(--color-muted-foreground)]">{description}</p>
              )}
            </div>
            <button
              onClick={onClose}
              aria-label="关闭"
              className="mt-0.5 shrink-0 text-[var(--color-muted-foreground)] transition-colors hover:text-[var(--color-foreground)]"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className={`flex shrink-0 items-center gap-3 border-t border-[var(--color-border)] px-6 py-4 ${footerClassName}`}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
