import type { ReactNode } from 'react';

interface CardProps {
  children: ReactNode;
  className?: string;
  /** 是否添加 hover 悬浮效果 */
  hoverable?: boolean;
}

export function Card({ children, className = '', hoverable = false }: CardProps) {
  return (
    <div
      className={`rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-6 ${hoverable ? 'transition-shadow duration-200 hover:shadow-md' : ''} ${className}`}
    >
      {children}
    </div>
  );
}