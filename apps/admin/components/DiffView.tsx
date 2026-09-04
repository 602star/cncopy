'use client';

import { formatFieldValue } from '@/lib/presentation';

/**
 * 字段级 Diff：对审计日志的 before/after 做递归对比，
 * 输出「删(红)/增(绿)/改(黄)/不变(灰)」的行，替换裸 JSON 并列展示。
 */

type ChangeKind = 'added' | 'removed' | 'changed' | 'unchanged';

interface ChangeRow {
  key: string;
  kind: ChangeKind;
  before: string;
  after: string;
}

/** 展开一层对比：合并 before/after 的 key，保持顺序。 */
function diffRows(before: Record<string, unknown>, after: Record<string, unknown>): ChangeRow[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const k of [...Object.keys(before), ...Object.keys(after)]) {
    if (seen.has(k)) continue;
    seen.add(k);
    keys.push(k);
  }

  return keys.map((key) => {
    const hasBefore = key in before;
    const hasAfter = key in after;
    const b = before[key];
    const a = after[key];

    if (!hasBefore) return { key, kind: 'added', before: '', after: formatFieldValue(a) };
    if (!hasAfter) return { key, kind: 'removed', before: formatFieldValue(b), after: '' };
    if (JSON.stringify(b) === JSON.stringify(a)) {
      return { key, kind: 'unchanged', before: formatFieldValue(b), after: formatFieldValue(a) };
    }
    return { key, kind: 'changed', before: formatFieldValue(b), after: formatFieldValue(a) };
  });
}

const KIND_STYLE: Record<ChangeKind, string> = {
  added: 'bg-[var(--color-success-soft)] text-[var(--color-success-soft-foreground)]',
  removed: 'bg-[var(--color-danger-soft)] text-[var(--color-danger-soft-foreground)]',
  changed: 'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-foreground)]',
  unchanged: 'text-[var(--color-muted-foreground)]',
};

const KIND_TAG: Record<ChangeKind, string> = {
  added: '+',
  removed: '−',
  changed: '~',
  unchanged: ' ',
};

const KIND_TAG_COLOR: Record<ChangeKind, string> = {
  added: 'text-[var(--color-success)]',
  removed: 'text-[var(--color-danger)]',
  changed: 'text-[var(--color-warning)]',
  unchanged: 'text-[var(--color-muted-foreground)]',
};

export default function DiffView({
  before,
  after,
  showUnchanged = false,
}: {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  /** 是否显示未变化字段（默认隐藏，聚焦变更）。 */
  showUnchanged?: boolean;
}) {
  // 创建（before 空）或删除（after 空）的特殊情况。
  const b = before ?? {};
  const a = after ?? {};

  const rows = diffRows(b, a).filter((r) => showUnchanged || r.kind !== 'unchanged');

  if (rows.length === 0) {
    return <p className="text-sm text-[var(--color-muted-foreground)]">无字段变更</p>;
  }

  return (
    <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)]">
      <div className="grid grid-cols-[1.5rem_10rem_1fr] gap-0 border-b border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-xs font-medium text-[var(--color-muted-foreground)] sm:grid-cols-[1.5rem_11rem_1fr]">
        <span />
        <span>字段</span>
        <span>变更值</span>
      </div>
      <div className="divide-y divide-[var(--color-border)]">
        {rows.map((row) => (
          <div
            key={row.key}
            className={`grid grid-cols-[1.5rem_10rem_1fr] gap-0 px-3 py-1.5 text-sm sm:grid-cols-[1.5rem_11rem_1fr] ${KIND_STYLE[row.kind]}`}
          >
            <span className={`font-mono ${KIND_TAG_COLOR[row.kind]}`}>{KIND_TAG[row.kind]}</span>
            <span className="truncate pr-3 font-medium">{row.key}</span>
            <span className="min-w-0 break-words">
              {row.kind === 'changed' ? (
                <span className="inline-flex flex-wrap items-center gap-1">
                  <span className="line-through opacity-70">{row.before}</span>
                  <span className="text-[var(--color-muted-foreground)]">→</span>
                  <span className="font-medium">{row.after}</span>
                </span>
              ) : (
                <span>{row.before || row.after}</span>
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
