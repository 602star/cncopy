'use client';

/**
 * 分段切换控件（替代各页面手写的 `rounded-lg bg-gray-100 p-1` 按钮组）。
 * 完整键盘可达：Tab 聚焦、Enter/Space 切换、aria-pressed 标注状态。
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = '',
}: {
  options: { value: T; label: React.ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      className={`inline-flex gap-0.5 rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-background)] p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`rounded-[calc(var(--radius)-2px)] px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-primary)] ${
              active
                ? 'bg-[var(--color-card-background)] text-[var(--color-foreground)] shadow-sm'
                : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
