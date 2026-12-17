'use client';

import Link from 'next/link';
import { useState, useEffect } from 'react';
import { Badge, Button, Card, Select } from '@cncopy/ui';
import { apiGet, useApi } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';

type Item = {
  fingerprint: string;
  href?: string;
  source: 'platform' | 'monitor';
  summary: string;
  detail: string;
  severity: string;
  status: string;
  dedupe_count: number;
  first_fired_at: string;
  last_fired_at: string;
  resolved_at: string | null;
  last_notified_at: string | null;
};
type ResponseData = { alerts: Item[]; enabled: boolean; configured: boolean };

const date = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
function destination(key: string) {
  if (key.startsWith('monitor:')) return '/observability';
  switch (key.split(':')[1]) {
    case 'node':
    case 'disk':
      return '/nodes';
    case 'authorization':
      return '/projects';
    case 'release':
      return '/releases';
    case 'feedback':
      return '/operations?feedback=' + key.split(':')[2];
    case 'stock':
      return '/redeem';
    case 'download':
      return '/stats';
    case 'sync':
      return '/sync';
    case 'pan':
      return '/pan';
    default:
      return '/logs';
  }
}

export default function AlertsPage() {
  const { data, error, loading, reload } = useApi<ResponseData>(
    () => apiGet('/api/alerts', { toast: false }),
    [],
  );
  const [filter, setFilter] = useState('all');
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void reload();
    }, 60000);
    return () => clearInterval(timer);
  }, [reload]);
  const items = data?.alerts ?? [];
  const firing = items.filter((a) => a.status === 'firing');
  const critical = firing.filter((a) => a.severity === 'critical');
  const shown = items.filter(
    (a) =>
      filter === 'all' ||
      a.status === filter ||
      (filter === 'critical' && a.status === 'firing' && a.severity === 'critical'),
  );
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="告警中心"
        description="平台巡检与 Alertmanager · 时间按上海时区显示，每分钟刷新"
        actions={
          <>
            <Link className="text-sm text-[var(--color-primary)] hover:underline" href="/settings">
              通知设置
            </Link>
            <Button variant="secondary" loading={loading} onClick={() => void reload()}>
              刷新
            </Button>
          </>
        }
      />
      {error ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : !data ? (
        <p role="status">正在加载告警…</p>
      ) : (
        <>
          <div className="mb-5 grid gap-4 sm:grid-cols-3">
            {(
              [
                ['当前告警', firing.length],
                ['严重告警', critical.length],
                ['最近恢复', items.length - firing.length],
              ] as const
            ).map(([label, count]) => (
              <Card key={label}>
                <p className="text-sm text-[var(--color-muted-foreground)]">{label}</p>
                <p
                  className={`mt-1 text-2xl font-bold tabular-nums ${label === '严重告警' && count ? 'text-[var(--color-danger)]' : ''}`}
                >
                  {count}
                </p>
              </Card>
            ))}
          </div>
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[var(--color-muted-foreground)]">
                {!data.enabled
                  ? '外部通知已关闭，告警仍会记录。'
                  : !data.configured
                    ? '尚未配置通知渠道，告警仍会记录。'
                    : '外部通知已开启，按渠道的最低级别发送。'}
              </p>
              <Select
                aria-label="筛选告警"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                options={[
                  { label: '全部状态', value: 'all' },
                  { label: '处理中', value: 'firing' },
                  { label: '仅严重', value: 'critical' },
                  { label: '已恢复', value: 'resolved' },
                ]}
              />
            </div>
            {!shown.length && (
              <p className="py-10 text-center text-sm text-[var(--color-muted-foreground)]">
                {items.length ? '没有符合筛选条件的告警' : '暂无告警记录'}
              </p>
            )}
            <ul>
              {shown.map((a) => {
                const recovered = a.status === 'resolved';
                return (
                  <li key={a.fingerprint} className="border-t border-[var(--color-border)] py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={
                          recovered ? 'success' : a.severity === 'critical' ? 'danger' : 'warning'
                        }
                      >
                        {recovered ? '已恢复' : a.severity === 'critical' ? '严重' : '警告'}
                      </Badge>
                      <h2 className="min-w-0 break-all text-sm font-semibold">{a.summary}</h2>
                      <Link
                        className="ml-auto text-xs text-[var(--color-primary)] hover:underline"
                        href={a.href ?? destination(a.fingerprint)}
                      >
                        查看详情 →
                      </Link>
                    </div>
                    {a.detail !== a.summary && <p className="mt-2 break-all text-sm">{a.detail}</p>}
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-muted-foreground)]">
                      <span>{a.source === 'platform' ? '平台巡检' : 'Alertmanager'}</span>
                      <span>首次触发 {date(a.first_fired_at)}</span>
                      <span>
                        {a.resolved_at
                          ? '恢复于 ' + date(a.resolved_at)
                          : '最近触发 ' + date(a.last_fired_at)}
                      </span>
                      <span>累计触发 {a.dedupe_count} 次</span>
                      <span>
                        {a.last_notified_at ? '最近通知 ' + date(a.last_notified_at) : '未发送通知'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
              展示全部当前告警和近 30 天最近恢复的 100 条记录。同一问题再次触发时更新原记录。
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
