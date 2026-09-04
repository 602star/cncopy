'use client';

import { RANGE_OPTIONS, type RangeKey } from '@/lib/time-range';

/** 时间范围快捷 chips（今天 / 24 小时 / 7 天 / 30 天 / 全部），各日志 Tab 共用。 */
export function RangeChips({ value, onChange }: { value: RangeKey; onChange: (r: RangeKey) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {RANGE_OPTIONS.map((o) => {
        const active = value === o.key;
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${
              active
                ? 'bg-[var(--color-primary)] text-[var(--color-primary-foreground)]'
                : 'text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)]'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
