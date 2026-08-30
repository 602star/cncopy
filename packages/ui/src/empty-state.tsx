import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className = '' }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center justify-center py-12 text-center ${className}`}>
      {icon && (
        <div aria-hidden className="mb-1 flex h-12 w-12 items-center justify-center rounded-[var(--radius)] bg-[var(--color-border)] text-[var(--color-muted-foreground)]">
          {icon}
        </div>
      )}
      <h3 className="mt-4 text-base font-semibold text-[var(--color-foreground)]">{title}</h3>
      {description && (
        <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}