import type { ReactNode } from 'react';

type BadgeVariant = 'default' | 'success' | 'warning' | 'danger' | 'info';

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  /** 仅显示彩色圆点 + 文字 */
  dot?: boolean;
  className?: string;
}

const variantStyles: Record<BadgeVariant, string> = {
  default: 'bg-[var(--color-card-background)] text-[var(--color-foreground)]',
  success: 'bg-[var(--color-success-soft)] text-[var(--color-success-soft-foreground)]',
  warning: 'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-foreground)]',
  danger: 'bg-[var(--color-danger-soft)] text-[var(--color-danger-soft-foreground)]',
  info: 'bg-[var(--color-info-soft)] text-[var(--color-info-soft-foreground)]',
};

const dotColors: Record<BadgeVariant, string> = {
  default: 'bg-[var(--color-muted-foreground)]',
  success: 'bg-[var(--color-success)]',
  warning: 'bg-[var(--color-warning)]',
  danger: 'bg-[var(--color-danger)]',
  info: 'bg-[var(--color-info)]',
};

export function Badge({ children, variant = 'default', dot = false, className = '' }: BadgeProps) {
  if (dot) {
    return (
      <span className={`inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-muted-foreground)] ${className}`}>
        <span className={`inline-block h-2 w-2 rounded-full ${dotColors[variant]}`} />
        {children}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${variantStyles[variant]} ${className}`}
    >
      {children}
    </span>
  );
}