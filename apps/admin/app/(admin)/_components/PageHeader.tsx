import type { ReactNode } from 'react';

/**
 * 后台通用页面头：标题 + 描述 + 右侧操作区。
 * 统一所有列表页的头部视觉（此前每个页面手写一遍且样式不一致）。
 */
export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {back}
          <h1 className="text-2xl font-bold tracking-tight text-[var(--color-foreground)]">
            {title}
          </h1>
        </div>
        {description && (
          <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
