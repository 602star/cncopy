'use client';

import { formatFieldValue } from '@/lib/presentation';

/**
 * 日志 context 的结构化渲染：把 JSON 文本替换为 KPI 卡片 / 键值网格，
 * 关键字段做中文标签与友好格式化（耗时、触发方式、布尔等）。
 */

const KEY_LABELS: Record<string, string> = {
  project_id: '项目 ID',
  project_key: '项目标识',
  trigger: '触发方式',
  releases: 'Release 数',
  writes: '写入数',
  removed: '移除数',
  suspected_removed: '疑似移除',
  duration_ms: '耗时',
  due: '到期项目',
  ok: '成功',
  not_modified: '未变更',
  errored: '失败',
  skipped: '跳过',
  count: '数量',
  task: '任务',
  status: '状态',
  message: '消息',
  retention_days: '留存天数',
  total: '总数',
  job_id: '任务 ID',
  job_ids: '任务列表',
  ids: 'ID 列表',
};

/** 同步 cycle 汇总的特征键。 */
const SYNC_CYCLE_KEYS = ['due', 'ok', 'not_modified', 'errored', 'skipped'];
/** 单项目同步的特征键。 */
const SYNC_PROJECT_KEYS = ['releases', 'writes', 'removed', 'suspected_removed', 'duration_ms'];

function hasAnyKey(ctx: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((k) => k in ctx);
}

function formatDuration(ms: unknown): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return formatFieldValue(ms);
  if (n < 1000) return `${Math.round(n)} ms`;
  if (n < 60_000) return `${(n / 1000).toFixed(1)} 秒`;
  return `${(n / 60_000).toFixed(1)} 分钟`;
}

function formatValue(key: string, value: unknown): string {
  if (key === 'duration_ms') return formatDuration(value);
  if (key === 'trigger') {
    return value === 'manual' ? '手动' : value === 'auto' ? '自动' : formatFieldValue(value);
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value === null) return '—';
  return formatFieldValue(value);
}

function labelOf(key: string): string {
  return KEY_LABELS[key] ?? key.replace(/_/g, ' ');
}

/** KPI 卡片（用于同步类日志）。 */
function KpiGrid({ entries }: { entries: { key: string; value: unknown }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {entries.map(({ key, value }) => (
        <div
          key={key}
          className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-background)] p-3"
        >
          <p className="text-xs text-[var(--color-muted-foreground)]">{labelOf(key)}</p>
          <p className="mt-0.5 text-lg font-semibold text-[var(--color-foreground)]">{formatValue(key, value)}</p>
        </div>
      ))}
    </div>
  );
}

/** 通用键值网格。 */
function KvGrid({ entries }: { entries: { key: string; value: unknown }[] }) {
  return (
    <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)]">
      <div className="divide-y divide-[var(--color-border)]">
        {entries.map(({ key, value }) => (
          <div key={key} className="grid grid-cols-[9rem_1fr] gap-3 px-3 py-2 text-sm">
            <span className="font-medium text-[var(--color-muted-foreground)]">{labelOf(key)}</span>
            <span className="min-w-0 break-words text-[var(--color-foreground)]">{formatValue(key, value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function LogContext({
  message: _message,
  context,
}: {
  message: string;
  context: Record<string, unknown> | null;
}) {
  if (!context || Object.keys(context).length === 0) {
    return <p className="text-sm text-[var(--color-muted-foreground)]">无上下文</p>;
  }

  // 同步类日志 → KPI 卡片（优先取更具体的单项目特征）。
  const order = ['project_key', 'project_id', ...SYNC_PROJECT_KEYS, ...SYNC_CYCLE_KEYS];
  const kpiKeys = order.filter((k) => k in context);
  const isSync = hasAnyKey(context, SYNC_PROJECT_KEYS) || hasAnyKey(context, SYNC_CYCLE_KEYS);

  if (isSync) {
    const kpiEntries = kpiKeys.map((key) => ({ key, value: context[key] }));
    const restEntries = Object.entries(context)
      .filter(([k]) => !kpiKeys.includes(k))
      .map(([key, value]) => ({ key, value }));

    return (
      <div className="space-y-4">
        <KpiGrid entries={kpiEntries} />
        {restEntries.length > 0 && <KvGrid entries={restEntries} />}
      </div>
    );
  }

  const entries = Object.entries(context).map(([key, value]) => ({ key, value }));
  return <KvGrid entries={entries} />;
}
