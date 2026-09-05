'use client';

import { useRef, type ReactNode } from 'react';
import { useDialogLifecycle } from './use-dialog';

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
  /** 是否允许点击遮罩关闭（默认 true）。危险操作弹窗可关闭以防误触。 */
  closable?: boolean;
}

/**
 * 弹窗宽度令牌(响应式):
 * - sm 400px  确认框 / 单字段提示
 * - md 576px  单列表单
 * - lg 720px  双列表单(项目/广告/域名编辑等,配 sm:grid-cols-2)
 * - xl 896px  详情浏览 / 复杂编辑器(主题/Release/指标历史)
 *
 * 手机(<sm)全宽贴边,平板按视口 92% 收缩,桌面用固定档宽。
 * 此前 md=max-w-lg(512px) 内放双列 grid,单列仅 ~230px,输入框被挤成一团。
 */
const SIZE_CLASS: Record<ModalSize, string> = {
  sm: 'sm:max-w-[min(400px,92vw)]',
  md: 'sm:max-w-[min(576px,92vw)]',
  lg: 'sm:max-w-[min(720px,92vw)]',
  xl: 'sm:max-w-[min(896px,92vw)]',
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
  closable = true,
}: ModalProps) {
  const { mounted, visible, panelRef } = useDialogLifecycle(open, onClose);
  const titleId = useRef(`modal-title-${Math.random().toString(36).slice(2)}`).current;

  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center bg-[var(--color-overlay)] p-0 transition-opacity duration-150 sm:items-center sm:p-6 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={(e) => {
        if (closable && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`flex max-h-[92vh] w-full flex-col ${SIZE_CLASS[size]} overflow-hidden rounded-t-[var(--radius)] border border-t-0 border-[var(--color-border)] bg-[var(--color-card-background)] shadow-xl transition-all duration-150 focus:outline-none sm:max-h-[calc(100vh-3rem)] sm:rounded-[var(--radius)] sm:border-t ${
          visible ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-4 scale-[0.98] opacity-0'
        } ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
      >
        {(title || closable) && (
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
            {closable && (
              <button
                onClick={onClose}
                aria-label="关闭"
                className="mt-0.5 shrink-0 rounded-[var(--radius)] p-1 text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-border)] hover:text-[var(--color-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-primary)]"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div className={`flex shrink-0 items-center gap-3 border-t border-[var(--color-border)] bg-[var(--color-background)] px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4 ${footerClassName}`}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
