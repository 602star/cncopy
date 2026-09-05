import type { ReactNode } from 'react';

export type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'info';

const TONE_VALUE: Record<StatTone, string> = {
  default: 'text-[var(--color-foreground)]',
  success: 'text-[var(--color-success)]',
  warning: 'text-[var(--color-warning)]',
  danger: 'text-[var(--color-danger)]',
  info: 'text-[var(--color-primary)]',
};

/**
 * 档案式统计卡：等宽数字 + 主色竖条。
 * 从 dashboard-client 中抽出，供仪表盘 / 节点 / 兑换码等页面共用。
 */
export function StatCard({
  label,
  value,
  sub,
  tone = 'default',
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: StatTone;
}) {
  return (
    <div className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
      <p className="font-data text-xs font-medium uppercase tracking-wider text-[var(--color-muted-foreground)]">
        {label}
      </p>
      <div className="mt-2 flex items-baseline gap-2">
        <p className={`font-data text-3xl font-bold ${TONE_VALUE[tone]}`}>{value}</p>
      </div>
      {sub && <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">{sub}</p>}
    </div>
  );
}
