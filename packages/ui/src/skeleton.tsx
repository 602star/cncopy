interface SkeletonProps {
  className?: string;
  /** 变体: text=单行文字, title=标题, card=卡片, circle=圆形 */
  variant?: 'text' | 'title' | 'card' | 'circle' | 'rect';
  width?: string;
  height?: string;
}

const variantDefaults: Record<string, { width: string; height: string }> = {
  text: { width: '100%', height: '1rem' },
  title: { width: '60%', height: '1.5rem' },
  card: { width: '100%', height: '12rem' },
  circle: { width: '3rem', height: '3rem' },
  rect: { width: '100%', height: '4rem' },
};

export function Skeleton({ className = '', variant = 'text', width, height }: SkeletonProps) {
  const def = variantDefaults[variant]!;
  return (
    <div
      className={`animate-pulse rounded-[var(--radius)] bg-[var(--color-border)] ${className}`}
      style={{
        width: width ?? def.width,
        height: height ?? def.height,
      }}
      aria-hidden="true"
    />
  );
}