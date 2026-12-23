import Link from 'next/link';
import { Badge, Card } from '@cncopy/ui';
import type { SqliteReport } from '@/lib/sqlite-monitor';

function duration(ms: number) {
  if (ms < 60000) return Math.floor(ms / 1000) + ' 秒';
  if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟';
  return (ms / 3600000).toFixed(1) + ' 小时';
}

function formatNumber(n: number): string {
  return n.toLocaleString('zh-CN');
}

function dbNotes(r: SqliteReport, isPrimary: boolean): string[] {
  const notes: string[] = [];
  if (!r.lockAvailable || (r.current === null && r.trend.length > 1)) {
    notes.push('部分采样不可用，请检查 WAL 状态');
  }
  if (r.busy || (r.p99 ?? 0) > 10) {
    notes.push('写锁存在等待，请检查长事务或高频批量写入');
  }
  if (isPrimary && r.elapsed >= 840000 && (r.average ?? 0) >= 500) {
    notes.push(
      (r.average ?? 0) >= 1000
        ? '建议用真实峰值验证 PostgreSQL 迁移方案'
        : '建议回放两倍峰值并核对业务延迟',
    );
  }
  return notes;
}

function SingleDbCard({
  title,
  fileName,
  subtitle,
  report: r,
  accentClass,
  formatBytes,
  tables,
  tableLabels,
  isPrimary,
}: {
  title: string;
  fileName: string;
  subtitle: string;
  report: SqliteReport | null;
  accentClass: string;
  formatBytes: (bytes: number | null | undefined) => string;
  tables: Array<{ table: string; rows: number }>;
  tableLabels: Record<string, string>;
  isPrimary: boolean;
}) {
  if (!r) {
    return (
      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-foreground)]">
              {title}{' '}
              <span className="font-data text-xs font-normal text-[var(--color-muted-foreground)]">
                ({fileName})
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">{subtitle}</p>
          </div>
          <Badge variant="default">未就绪</Badge>
        </div>
        <p className="mt-4 text-sm text-[var(--color-muted-foreground)]">
          采样尚未就绪或未启用独立文件。请检查数据库目录权限与 Python 3 环境。
        </p>
      </div>
    );
  }

  const peak = Math.max(0, ...r.trend.map((s) => s.rate ?? 0));
  const notes = dbNotes(r, isPrimary);
  const hasWarn = notes.length > 0;

  return (
    <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--color-foreground)]">{title}</h2>
              <code className="rounded bg-[var(--color-background)] px-1.5 py-0.5 font-data text-xs text-[var(--color-muted-foreground)]">
                {fileName}
              </code>
            </div>
            <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">{subtitle}</p>
          </div>
          <Badge variant={hasWarn ? 'warning' : 'success'}>
            {hasWarn ? '需关注' : '运行正常'}
          </Badge>
        </div>

        {/* 4 项核心指标 */}
        <dl className="my-4 grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
            <dt className="text-xs text-[var(--color-muted-foreground)]">数据文件体积</dt>
            <dd className="mt-1 font-data text-lg font-bold text-[var(--color-foreground)]">
              {formatBytes(r.size)}
            </dd>
            <dd className="mt-0.5 font-data text-[11px] text-[var(--color-muted-foreground)]">
              {duration(r.at - r.since)} 内 {r.growth < 0 ? '−' : '+'}
              {formatBytes(Math.abs(r.growth))}
            </dd>
          </div>

          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
            <dt className="text-xs text-[var(--color-muted-foreground)]">WAL 日志体积</dt>
            <dd className="mt-1 font-data text-lg font-bold text-[var(--color-foreground)]">
              {formatBytes(r.wal)}
            </dd>
            <dd className="mt-0.5 font-data text-[11px] text-[var(--color-muted-foreground)]">
              有效采样 {duration(r.elapsed)}
            </dd>
          </div>

          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
            <dt className="text-xs text-[var(--color-muted-foreground)]">写事务速率</dt>
            <dd className="mt-1 font-data text-lg font-bold text-[var(--color-foreground)]">
              {r.current !== null ? `${r.current.toFixed(2)} 笔/秒` : '—'}
            </dd>
            <dd className="mt-0.5 font-data text-[11px] text-[var(--color-muted-foreground)]">
              窗口均值 {r.average !== null ? `${r.average.toFixed(2)}` : '—'} · 峰值{' '}
              {r.elapsed ? peak.toFixed(2) : '—'}
            </dd>
          </div>

          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
            <dt className="text-xs text-[var(--color-muted-foreground)]">写锁探测 P99</dt>
            <dd className="mt-1 font-data text-lg font-bold text-[var(--color-foreground)]">
              {r.p99 !== null ? `${r.p99.toFixed(3)} ms` : '—'}
            </dd>
            <dd className="mt-0.5 font-data text-[11px] text-[var(--color-muted-foreground)]">
              成功 {r.successes} 次 · 超时{' '}
              <span className={r.busy > 0 ? 'font-semibold text-[var(--color-danger)]' : ''}>
                {r.busy}
              </span>{' '}
              次
            </dd>
          </div>
        </dl>

        {/* 15 分钟 WAL 提交速率柱状图 */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--color-muted-foreground)]">
            <span>最近 15 分钟 WAL 提交速率（每 5 秒采样）</span>
            <span className="font-data">峰值 {r.elapsed ? peak.toFixed(2) : '—'} 笔/秒</span>
          </div>
          <svg
            className={`h-14 w-full border-b border-[var(--color-border)] ${accentClass}`}
            viewBox="0 0 900 56"
            preserveAspectRatio="none"
            role="img"
            aria-label={`${title}每秒写事务趋势`}
          >
            {r.trend.map((s) =>
              s.rate === null ? null : (
                <rect
                  key={s.at}
                  x={896 - (r.at - s.at) / 1000}
                  width="4"
                  height={1 + (54 * s.rate) / (peak || 1)}
                  y={55 - (54 * s.rate) / (peak || 1)}
                  fill="currentColor"
                >
                  <title>
                    {new Date(s.at).toLocaleTimeString()} · {s.rate.toFixed(2)} 笔/秒
                  </title>
                </rect>
              ),
            )}
          </svg>
        </div>

        {/* Web 慢查询提示（主库附带） */}
        {isPrimary && r.web && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--color-background)] px-3 py-2 text-xs">
            <span className="text-[var(--color-muted-foreground)]">前台 Web SQLite 观测</span>
            <span className="font-data text-[var(--color-foreground)]">
              累计 {formatNumber(r.web.queries)} 次 · 慢查询 {r.web.slow} · 锁失败 {r.web.locks}
              （阈值 {r.web.threshold} ms）
            </span>
          </div>
        )}

        {notes.map((note) => (
          <p key={note} className="mt-2 text-xs text-[var(--color-warning)]">
            ⚠ {note}
          </p>
        ))}
      </div>

      {/* 该库核心表行数 */}
      {tables.length > 0 && (
        <div className="mt-4 border-t border-[var(--color-border)] pt-3">
          <p className="mb-2 text-xs font-semibold text-[var(--color-muted-foreground)]">
            归属核心表行数
          </p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            {tables.map((t) => (
              <div key={t.table} className="flex items-center justify-between">
                <span className="truncate text-[var(--color-muted-foreground)]">
                  {tableLabels[t.table] ?? t.table}
                </span>
                <span className="font-data font-medium text-[var(--color-foreground)]">
                  {formatNumber(t.rows)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const ANALYTICS_TABLES = new Set([
  'download_events',
  'download_sessions',
  'system_logs',
  'gateway_metrics',
]);

export function SqlitePanel({
  report: r,
  analytics,
  formatBytes,
  tableRows = [],
  tableLabels = {},
}: {
  report: SqliteReport | null;
  analytics: SqliteReport | null;
  formatBytes: (bytes: number | null | undefined) => string;
  tableRows?: Array<{ table: string; rows: number }>;
  tableLabels?: Record<string, string>;
}) {
  const primaryTables = tableRows.filter((t) => !ANALYTICS_TABLES.has(t.table));
  const analyticsTables = tableRows.filter((t) => ANALYTICS_TABLES.has(t.table));
  const queues = r?.queues ?? [];

  return (
    <div className="space-y-5">
      {/* 双数据库独立卡片：主业务库 vs 独立统计库 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SingleDbCard
          title="主业务库"
          fileName="cncopy.db"
          subtitle="项目、站点、发布版本、兑换码、审计日志与系统配置"
          report={r}
          accentClass="text-[var(--color-primary)]"
          formatBytes={formatBytes}
          tables={primaryTables}
          tableLabels={tableLabels}
          isPrimary
        />
        <SingleDbCard
          title="独立统计库"
          fileName="analytics.db"
          subtitle="页面访问、下载会话/事件、广告与系统观测指标（与主库物理隔离）"
          report={analytics}
          accentClass="text-[#7c3aed]"
          formatBytes={formatBytes}
          tables={analyticsTables}
          tableLabels={tableLabels}
          isPrimary={false}
        />
      </div>

      {/* 异步写入缓冲队列（独立小库） */}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--color-foreground)]">
              本地事件缓冲队列（写往统计库的异步缓冲文件）
            </h3>
            <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
              写锁探测仅统计成功取锁（等待上限 50 ms），窗口数据在 Admin 重启后重新累计。
            </p>
          </div>
          <Link
            className="text-xs font-medium text-[var(--color-primary)] no-underline hover:underline"
            href="/ops"
          >
            前往运维处理积压 →
          </Link>
        </div>
        {queues.length === 0 ? (
          <p className="text-xs text-[var(--color-muted-foreground)]">暂无待处理事件缓冲队列。</p>
        ) : (
          <div className="divide-y divide-[var(--color-border)]">
            {queues.map((q) => {
              const age = q.firstAt && r ? Math.max(0, r.at - q.firstAt * 1000) : null;
              const label =
                q.name === 'web-ad.db'
                  ? 'Web 广告队列'
                  : q.name === 'web-download.db'
                    ? 'Web 下载队列'
                    : '网关队列 ' + q.name.slice(8, 16);
              const warn = q.pending === null || (q.isolated ?? 0) > 0 || (age ?? 0) > 60000;
              return (
                <div
                  key={q.name}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <span className="font-medium text-[var(--color-foreground)]">{label}</span>
                  <span
                    className={
                      warn ? 'font-data text-xs text-[var(--color-warning)]' : 'font-data text-xs'
                    }
                  >
                    {q.pending === null
                      ? '读取失败'
                      : `待处理 ${q.pending} · 队首等待 ${age === null ? '—' : duration(age)} · 已隔离 ${q.isolated}`}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
