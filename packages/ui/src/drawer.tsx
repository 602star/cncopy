'use client';

import { useRef, type ReactNode } from 'react';
import { useDialogLifecycle } from './use-dialog';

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

/**
 * 抽屉宽度令牌(响应式):手机全宽,桌面固定档宽。
 * sm 384 / md 448 / lg 512 / xl 640。
 */
const WIDTH_CLASS: Record<DrawerWidth, string> = {
  sm: 'w-full sm:max-w-sm',
  md: 'w-full sm:max-w-md',
  lg: 'w-full sm:max-w-lg',
  xl: 'w-full sm:max-w-xl',
};

/**
 * 右侧滑入抽屉，用于「快速浏览详情」场景（审计/日志详情等）。
 * 与 Modal 的居中弹层互补：抽屉更贴合「边看列表边看详情」的心智。
 * 动画：遮罩淡入 + 面板滑入/滑出（关闭时同样有滑出动画，不再瞬间消失）。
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
  const { mounted, visible, panelRef } = useDialogLifecycle(open, onClose);
  const titleId = useRef(`drawer-title-${Math.random().toString(36).slice(2)}`).current;
  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-end bg-[var(--color-overlay)] transition-opacity duration-150 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`flex h-full ${WIDTH_CLASS[width]} flex-col overflow-hidden border-l border-[var(--color-border)] bg-[var(--color-card-background)] shadow-xl transition-transform duration-150 ease-out focus:outline-none sm:border-l ${
          visible ? 'translate-x-0' : 'translate-x-full'
        } ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-4 sm:px-6">
          <div className="min-w-0">
            {title && (
              <h2 id={titleId} className="truncate text-lg font-semibold text-[var(--color-foreground)]">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 text-sm text-[var(--color-muted-foreground)]">{description}</p>
            )}
          </div>
            <button
              onClick={onClose}
              aria-label="关闭"
              className="mt-0.5 shrink-0 rounded-[var(--radius)] p-1 text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-border)] hover:text-[var(--color-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-primary)]"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div className={`flex shrink-0 items-center gap-3 border-t border-[var(--color-border)] bg-[var(--color-background)] px-5 py-4 sm:px-6 ${footerClassName}`}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
