import Link from 'next/link';
import { Card } from '@cncopy/ui';
import type { SqliteReport } from '@/lib/sqlite-monitor';

function duration(ms: number) {
  if (ms < 60000) return Math.floor(ms / 1000) + ' 秒';
  if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟';
  return (ms / 3600000).toFixed(1) + ' 小时';
}

export function SqlitePanel({
  report: r,
  analytics,
  formatBytes,
}: {
  report: SqliteReport | null;
  analytics: SqliteReport | null;
  formatBytes: (bytes: number) => string;
}) {
  if (!r)
    return (
      <Card className="mb-6">
        SQLite 采样尚未就绪或已中断。若持续无数据，请检查 Admin 的 Python 3 和数据库目录权限。
      </Card>
    );
  const peak = Math.max(...r.trend.map((s) => s.rate ?? 0));
  const notes: string[] = [];
  if (!r.lockAvailable || (r.current === null && r.trend.length > 1))
    notes.push('部分采样不可用，请检查 WAL 状态');
  if (r.busy || (r.p99 ?? 0) > 10) notes.push('写锁存在等待，请检查长事务和批量写入');
  if (r.elapsed >= 840000 && (r.average ?? 0) >= 500)
    notes.push(
      (r.average ?? 0) >= 1000
        ? '建议用真实峰值验证 PostgreSQL 迁移方案'
        : '建议回放两倍峰值并核对业务延迟',
    );
  const metrics = [
    ['主库 WAL', formatBytes(r.wal), 'cncopy.db'],
    ['统计库文件', analytics ? formatBytes(analytics.size) : '—', 'analytics.db'],
    ['统计库 WAL', analytics ? formatBytes(analytics.wal) : '—', '写锁超时 ' + (analytics?.busy ?? '—') + ' 次'],
    ['统计库写事务 / 秒', analytics?.current?.toFixed(2) ?? '—', '写锁 P99 ' + (analytics?.p99?.toFixed(3) ?? '—') + ' ms'],
    ['主库写事务 / 秒', r.current?.toFixed(2) ?? '—', '窗口均值 ' + (r.average?.toFixed(2) ?? '—')],
    [
      '写锁探测 P99',
      r.p99 === null ? '—' : r.p99.toFixed(3) + ' ms',
      '成功 ' + r.successes + ' 次 · 超时 ' + r.busy + ' 次',
    ],
    [
      '主库文件',
      formatBytes(r.size),
      duration(r.at - r.since) +
        ' 内变化 ' +
        (r.growth < 0 ? '−' : '+') +
        formatBytes(Math.abs(r.growth)),
    ],
    [
      'Web 慢查询 / 锁失败',
      r.web ? r.web.slow + ' / ' + r.web.locks : '—',
      r.web
        ? '累计 ' + r.web.queries.toLocaleString() + ' 次 · 阈值 ' + r.web.threshold + ' ms'
        : '等待 Web 上报',
    ],
  ];
  return (
    <Card className="mb-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">SQLite 主库与统计库</h2>
        <span className="text-xs text-[var(--color-muted-foreground)]">
          最近 15 分钟 · 有效写入采样 {duration(r.elapsed)} · 每 5 秒采样
        </span>
      </div>
      <dl className="my-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map(([label, value, detail]) => (
          <div key={label}>
            <dt className="text-sm text-[var(--color-muted-foreground)]">{label}</dt>
            <dd className="my-1 font-data text-xl font-semibold">{value}</dd>
            <dd className="text-xs text-[var(--color-muted-foreground)]">{detail}</dd>
          </div>
        ))}
      </dl>
      <div className="mb-1 flex justify-between text-xs text-[var(--color-muted-foreground)]">
        <span>主库 · WAL 提交速率</span>
        <span>峰值 {r.elapsed ? peak.toFixed(2) : '—'} 笔/秒</span>
      </div>
      <svg
        className="h-16 w-full border-b border-[var(--color-border)] text-[var(--color-primary)]"
        viewBox="0 0 900 64"
        preserveAspectRatio="none"
        role="img"
        aria-label="主库每秒写事务趋势，右侧为最新值"
      >
        {r.trend.map((s) =>
          s.rate === null ? null : (
            <rect
              key={s.at}
              x={896 - (r.at - s.at) / 1000}
              width="4"
              height={1 + (62 * s.rate) / (peak || 1)}
              y={63 - (62 * s.rate) / (peak || 1)}
              fill="currentColor"
            >
              <title>
                {new Date(s.at).toLocaleTimeString()} · {s.rate.toFixed(2)} 笔/秒
              </title>
            </rect>
          ),
        )}
      </svg>
      <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
        写锁耗时只统计成功的模拟取锁，等待上限 50 ms。请结合超时次数和业务耗时判断。窗口数据在 Admin
        重启后重新累计。
      </p>
      {notes.map((note) => (
        <p key={note} className="mt-2 text-sm text-[var(--color-warning)]">
          {note}
        </p>
      ))}
      <div className="mb-2 mt-5 flex items-center justify-between">
        <h3 className="text-sm font-semibold">事件队列</h3>
        <Link className="text-xs underline" href="/ops">
          查看与处理积压
        </Link>
      </div>
      {!r.queues.length && (
        <p className="text-sm text-[var(--color-muted-foreground)]">暂无事件队列</p>
      )}
      {r.queues.map((q) => {
        const age = q.firstAt ? Math.max(0, r.at - q.firstAt * 1000) : null;
        const label =
          q.name === 'web-ad.db'
            ? 'Web 广告'
            : q.name === 'web-download.db'
              ? 'Web 下载'
              : '网关 ' + q.name.slice(8, 16);
        return (
          <div
            key={q.name}
            className="flex flex-wrap justify-between gap-2 border-t border-[var(--color-border)] py-2 text-sm"
          >
            <span>{label}</span>
            <span
              className={
                q.pending === null || q.isolated || (age ?? 0) > 60000
                  ? 'text-[var(--color-warning)]'
                  : 'font-data'
              }
            >
              {q.pending === null
                ? '读取失败'
                : '待处理 ' +
                  q.pending +
                  ' · 队首等待 ' +
                  (age === null ? '—' : duration(age)) +
                  ' · 已隔离 ' +
                  q.isolated}
            </span>
          </div>
        );
      })}
    </Card>
  );
}
