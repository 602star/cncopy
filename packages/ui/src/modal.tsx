'use client';

import { useEffect, useRef, type ReactNode } from 'react';

type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** 可选：标题下方的一行说明，提升内容层次。 */
  description?: ReactNode;
  children: ReactNode;
  /** 可选：底部操作区（粘底，不随内容滚动）。 */
  footer?: ReactNode;
  /** 宽度预设：sm 384 / md 512 / lg 672 / xl 768。 */
  size?: ModalSize;
  /** 覆盖底部操作区的对齐方式，如 'justify-between' 实现左右分离。 */
  footerClassName?: string;
  className?: string;
}

const SIZE_CLASS: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
};

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  footerClassName = 'justify-end',
  className = '',
}: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-overlay)] p-4"
      onClick={(e) => {
        if (e.target === overlayRef.current) onClose();
      }}
    >
      <div
        className={`flex max-h-[calc(100vh-2rem)] w-full flex-col ${SIZE_CLASS[size]} overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] shadow-xl ${className}`}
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
