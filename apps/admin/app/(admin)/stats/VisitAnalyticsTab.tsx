'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge, Button, Card, Drawer, Input, Pagination, Select, Skeleton } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';
import { ResourceSelect } from '@/components/ResourceSelect';
import type { ResourceOption } from '@/lib/use-site-directory';
import { IpBadge } from '@/components/IpBadge';

type VisitRangeKey = '1h' | 'today' | 'yesterday' | '24h' | '7d' | '30d' | 'custom';
type TerminalTab = 'device' | 'browser' | 'os';

interface VisitOverview {
  lastVisitAt: string | null;
  bucketMode: '5m' | 'hour' | 'day';
  kpis: {
    pv: number;
    prevPv: number;
    uv: number;
    prevUv: number;
    sessions: number;
    prevSessions: number;
    active5m: number;
    active30m: number;
  };
  trend: Array<{ label: string; bucketSec: number; pv: number; uv: number }>;
  sources: Array<{ type: 'direct' | 'internal' | 'search' | 'external'; count: number }>;
  searchEngines: Array<{ name: string; count: number }>;
  utmSources: Array<{ source: string; campaign: string | null; count: number }>;
  regions: Array<{ label: string; count: number }>;
  devices: Array<{ name: string; count: number }>;
  browsers: Array<{ name: string; count: number }>;
  oses: Array<{ name: string; count: number }>;
  composition: {
    newVisitors: number;
    returningVisitors: number;
    memberVisitors: number;
    avgPvPerUv: number;
    bounceRate: number;
  };
  topPages: Array<{ path: string; pv: number; uv: number }>;
  landingPages: Array<{ path: string; sessions: number }>;
  siteRanking: Array<{
    siteId: number;
    domain: string;
    nameZh: string | null;
    pv: number;
    uv: number;
    sessions: number;
  }>;
}

interface AccessLogItem {
  id: number;
  siteId: number;
  domain: string;
  path: string;
  isNewVisitor: boolean;
  isMember: boolean;
  sourceType: 'direct' | 'internal' | 'search' | 'external';
  searchEngine: string | null;
  referrerHost: string | null;
  utmSource: string | null;
  country: string | null;
  city: string | null;
  device: 'desktop' | 'mobile' | 'tablet';
  browser: string;
  os: string;
  ip: string | null;
  createdAt: string;
}

const VISIT_RANGES: Array<{ key: VisitRangeKey; label: string }> = [
  { key: '1h', label: '近 1 小时' },
  { key: 'today', label: '今天' },
  { key: 'yesterday', label: '昨天' },
  { key: '24h', label: '近 24 小时' },
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
  { key: 'custom', label: '自定义' },
];

const SOURCE_META: Record<string, { label: string; color: string }> = {
  direct: { label: '直接访问', color: '#2563eb' },
  search: { label: '搜索引擎', color: '#0d9488' },
  external: { label: '外部链接', color: '#7c3aed' },
  internal: { label: '站内', color: '#ea580c' },
};

const DEVICE_LABEL: Record<string, string> = {
  desktop: '电脑',
  mobile: '手机',
  tablet: '平板',
};

const BUCKET_HINT: Record<'5m' | 'hour' | 'day', string> = {
  '5m': '每 5 分钟 · 本地时间',
  hour: '每小时 · 本地时间',
  day: '每天 · 本地时间',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '暂无访问';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
}

function formatNum(n: number): string {
  return n.toLocaleString('zh-CN');
}

function RatioBarList({
  items,
  total,
  emptyText = '暂无数据',
}: {
  items: Array<{ label: string; count: number }>;
  total: number;
  emptyText?: string;
}) {
  if (items.length === 0) {
    return <p className="py-4 text-center text-xs text-[var(--color-muted-foreground)]">{emptyText}</p>;
  }
  const denom = Math.max(1, total);
  return (
    <div className="space-y-3">
      {items.map((item) => {
        const pct = Math.round((item.count / denom) * 1000) / 10;
        return (
          <div key={item.label}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="truncate font-medium text-[var(--color-foreground)]">
                {item.label}
              </span>
              <span className="ml-2 shrink-0 font-data text-[var(--color-muted-foreground)]">
                {formatNum(item.count)} · {pct.toFixed(pct === 100 || pct === 0 ? 0 : 1)}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-border)]">
              <div
                className="h-full rounded-full bg-[var(--color-accent)]"
                style={{ width: `${Math.min(100, pct)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function VisitAnalyticsTab({
  siteId,
  onSiteChange,
  siteOptions,
}: {
  siteId: string;
  onSiteChange: (id: string) => void;
  siteOptions: ResourceOption[];
}) {
  const [range, setRange] = useState<VisitRangeKey>('24h');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date(Date.now() - 7 * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [terminalTab, setTerminalTab] = useState<TerminalTab>('device');
  const [pageListTab, setPageListTab] = useState<'top' | 'landing'>('top');

  const [data, setData] = useState<VisitOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 访问日志抽屉状态
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<AccessLogItem[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logPath, setLogPath] = useState('');
  const [logSource, setLogSource] = useState('');
  const [logDevice, setLogDevice] = useState('');
  const [logIp, setLogIp] = useState('');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ range });
      if (siteId) params.set('site_id', siteId);
      if (range === 'custom') {
        params.set('from', `${customFrom}T00:00:00+08:00`);
        params.set('to', `${customTo}T23:59:59+08:00`);
      }
      const res = await apiGet<VisitOverview>(`/api/analytics/overview?${params.toString()}`, {
        toast: false,
      });
      setData(res);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [range, siteId, customFrom, customTo]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [autoRefresh, load]);

  const loadLogs = useCallback(async () => {
    if (!logsOpen) return;
    setLogsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(logsPage),
        pageSize: '20',
      });
      if (siteId) params.set('site_id', siteId);
      if (logPath.trim()) params.set('path', logPath.trim());
      if (logSource) params.set('source', logSource);
      if (logDevice) params.set('device', logDevice);
      if (logIp.trim()) params.set('ip', logIp.trim());
      const res = await apiGet<{ logs: AccessLogItem[]; total: number }>(
        `/api/analytics/logs?${params.toString()}`,
        { toast: false },
      );
      setLogs(res.logs ?? []);
      setLogsTotal(res.total ?? 0);
    } catch {
      // handled
    } finally {
      setLogsLoading(false);
    }
  }, [logsOpen, logsPage, siteId, logPath, logSource, logDevice, logIp]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const totalSourceCount = (data?.sources ?? []).reduce((s, r) => s + r.count, 0);
  const sourcePieData = (data?.sources ?? []).map((s) => ({
    name: SOURCE_META[s.type]?.label ?? s.type,
    value: s.count,
    color: SOURCE_META[s.type]?.color ?? '#94a3b8',
  }));

  const terminalItems =
    terminalTab === 'device'
      ? (data?.devices ?? []).map((d) => ({ label: DEVICE_LABEL[d.name] ?? d.name, count: d.count }))
      : terminalTab === 'browser'
        ? (data?.browsers ?? []).map((b) => ({ label: b.name, count: b.count }))
        : (data?.oses ?? []).map((o) => ({ label: o.name, count: o.count }));
  const terminalTotal = terminalItems.reduce((s, r) => s + r.count, 0);
  const regionTotal = (data?.regions ?? []).reduce((s, r) => s + r.count, 0);
  const visitorTotal =
    (data?.composition.newVisitors ?? 0) + (data?.composition.returningVisitors ?? 0);

  return (
    <div className="space-y-5">
      {/* 顶部工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-data text-xs text-[var(--color-muted-foreground)]">
          前台页面 · 最近访问 {formatDateTime(data?.lastVisitAt ?? null)}
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <ResourceSelect
            kind="站点"
            ariaLabel="筛选站点"
            placeholder="全部站点"
            value={siteId}
            onChange={onSiteChange}
            options={siteOptions}
          />
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--color-foreground)]">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="accent-[var(--color-accent)]"
            />
            每 30 秒刷新
          </label>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            刷新
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLogsPage(1);
              setLogsOpen(true);
            }}
          >
            访问日志 →
          </Button>
        </div>
      </div>

      {/* 时间范围胶囊 */}
      <div className="flex flex-wrap items-center gap-2">
        {VISIT_RANGES.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => setRange(r.key)}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
              range === r.key
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-foreground)]'
                : 'border border-[var(--color-border)] bg-[var(--color-card-background)] text-[var(--color-foreground)] hover:bg-[var(--color-border)]/60'
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      {range === 'custom' && (
        <Card>
          <div className="flex flex-wrap items-end gap-4">
            <Input
              type="date"
              label="开始日期（上海）"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
            <Input
              type="date"
              label="结束日期（包含当天）"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          </div>
        </Card>
      )}

      {error ? (
        <Card>
          <p className="text-sm text-[var(--color-danger)]">加载失败：{error}</p>
        </Card>
      ) : loading && !data ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Card key={i}>
                <Skeleton variant="text" width="5rem" />
                <Skeleton variant="title" width="4rem" height="2rem" />
              </Card>
            ))}
          </div>
          <Card>
            <Skeleton variant="rect" height="16rem" />
          </Card>
        </div>
      ) : data ? (
        <>
          {/* 4 张核心 KPI 卡 */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <p className="text-sm text-[var(--color-muted-foreground)]">浏览量 PV</p>
              <p className="mt-2 font-data text-3xl font-bold text-[var(--color-foreground)]">
                {formatNum(data.kpis.pv)}
              </p>
              <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
                上期为 {formatNum(data.kpis.prevPv)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <p className="text-sm text-[var(--color-muted-foreground)]">独立访客 UV</p>
              <p className="mt-2 font-data text-3xl font-bold text-[var(--color-foreground)]">
                {formatNum(data.kpis.uv)}
              </p>
              <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
                上期为 {formatNum(data.kpis.prevUv)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <p className="text-sm text-[var(--color-muted-foreground)]">近 5 分钟活跃</p>
              <p className="mt-2 font-data text-3xl font-bold text-[var(--color-accent)]">
                {formatNum(data.kpis.active5m)}
              </p>
              <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
                近 30 分钟 {formatNum(data.kpis.active30m)} 人
              </p>
            </div>
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <p className="text-sm text-[var(--color-muted-foreground)]">会话次数</p>
              <p className="mt-2 font-data text-3xl font-bold text-[var(--color-foreground)]">
                {formatNum(data.kpis.sessions)}
              </p>
              <p className="mt-2 font-data text-xs text-[var(--color-muted-foreground)]">
                上期为 {formatNum(data.kpis.prevSessions)}
              </p>
            </div>
          </div>

          {/* 中部：访问趋势（2/3）+ 访问来源环形图（1/3） */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 lg:col-span-2">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[var(--color-foreground)]">访问趋势</h2>
                <div className="flex items-center gap-4 text-xs text-[var(--color-muted-foreground)]">
                  <span>{BUCKET_HINT[data.bucketMode]}</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#ea580c]" />
                    浏览量 PV
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#0d9488]" />
                    独立访客 UV
                  </span>
                </div>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.trend} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                      minTickGap={24}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--color-card-background)',
                        borderColor: 'var(--color-border)',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="pv"
                      name="浏览量 PV"
                      stroke="#ea580c"
                      fill="#ea580c"
                      fillOpacity={0.12}
                      strokeWidth={2}
                      dot={{ r: 2.5 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="uv"
                      name="独立访客 UV"
                      stroke="#0d9488"
                      fill="#0d9488"
                      fillOpacity={0.08}
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      dot={{ r: 2.5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--color-foreground)]">访问来源</h2>
                <span className="text-xs text-[var(--color-muted-foreground)]">按会话入口</span>
              </div>

              {totalSourceCount === 0 ? (
                <p className="py-12 text-center text-xs text-[var(--color-muted-foreground)]">
                  当前时间范围内暂无会话来源数据
                </p>
              ) : (
                <div className="my-2 h-48 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={sourcePieData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius="55%"
                        outerRadius="82%"
                        paddingAngle={sourcePieData.length > 1 ? 2 : 0}
                      >
                        {sourcePieData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
                  {sourcePieData.map((entry) => (
                    <span key={entry.name} className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-sm"
                        style={{ backgroundColor: entry.color }}
                      />
                      <span>{entry.name}</span>
                      <span className="font-data text-[var(--color-muted-foreground)]">
                        {entry.value}
                      </span>
                    </span>
                  ))}
                </div>
                {data.searchEngines.length > 0 && (
                  <div className="border-t border-[var(--color-border)] pt-2">
                    <p className="mb-1 text-[11px] text-[var(--color-muted-foreground)]">
                      搜索引擎细分
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {data.searchEngines.map((se) => (
                        <Badge key={se.name} variant="default">
                          {se.name} {se.count}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 底部三栏：访客地区 / 访问终端 / 访客构成 */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--color-foreground)]">访客地区</h2>
                <span className="text-xs text-[var(--color-muted-foreground)]">按浏览量</span>
              </div>
              <RatioBarList items={data.regions} total={regionTotal} emptyText="暂无地区数据" />
            </div>

            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--color-foreground)]">访问终端</h2>
                <span className="text-xs text-[var(--color-muted-foreground)]">按浏览量</span>
              </div>
              <div className="mb-3 flex items-center gap-3 text-xs">
                {(
                  [
                    ['device', '设备'],
                    ['browser', '浏览器'],
                    ['os', '系统'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTerminalTab(k)}
                    className={`font-medium transition-colors ${
                      terminalTab === k
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <RatioBarList items={terminalItems} total={terminalTotal} emptyText="暂无终端数据" />
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-[var(--color-foreground)]">
                    访客构成
                  </h2>
                  <span className="text-xs text-[var(--color-muted-foreground)]">按浏览器去重</span>
                </div>
                <RatioBarList
                  items={[
                    { label: '新访客', count: data.composition.newVisitors },
                    { label: '回访访客', count: data.composition.returningVisitors },
                  ]}
                  total={visitorTotal}
                />
              </div>
              <p className="mt-4 border-t border-[var(--color-border)] pt-3 font-data text-xs text-[var(--color-muted-foreground)]">
                登录访客 {formatNum(data.composition.memberVisitors)} · 人均浏览{' '}
                {data.composition.avgPvPerUv.toFixed(1)} · 跳出率{' '}
                {data.composition.bounceRate.toFixed(1)}%
              </p>
            </div>
          </div>

          {/* 运营补充：热门页面 & 入口页 + 多站点/UTM 分布 */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-[var(--color-foreground)]">
                  受访页面分析
                </h2>
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setPageListTab('top')}
                    className={`font-medium ${
                      pageListTab === 'top'
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-muted-foreground)]'
                    }`}
                  >
                    热门页面
                  </button>
                  <button
                    type="button"
                    onClick={() => setPageListTab('landing')}
                    className={`font-medium ${
                      pageListTab === 'landing'
                        ? 'text-[var(--color-accent)]'
                        : 'text-[var(--color-muted-foreground)]'
                    }`}
                  >
                    入口着陆页
                  </button>
                </div>
              </div>
              {pageListTab === 'top' ? (
                data.topPages.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--color-muted-foreground)]">
                    暂无页面访问记录
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                          <th className="pb-2">页面路径</th>
                          <th className="pb-2 text-right">PV</th>
                          <th className="pb-2 text-right">UV</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {data.topPages.map((p) => (
                          <tr key={p.path}>
                            <td className="max-w-[260px] truncate py-2 font-data text-xs">
                              {p.path}
                            </td>
                            <td className="py-2 text-right font-data text-xs">
                              {formatNum(p.pv)}
                            </td>
                            <td className="py-2 text-right font-data text-xs text-[var(--color-muted-foreground)]">
                              {formatNum(p.uv)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : data.landingPages.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--color-muted-foreground)]">
                  暂无入口页记录
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                        <th className="pb-2">着陆路径</th>
                        <th className="pb-2 text-right">入口会话数</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {data.landingPages.map((p) => (
                        <tr key={p.path}>
                          <td className="max-w-[300px] truncate py-2 font-data text-xs">
                            {p.path}
                          </td>
                          <td className="py-2 text-right font-data text-xs">
                            {formatNum(p.sessions)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
              <h2 className="mb-3 text-base font-semibold text-[var(--color-foreground)]">
                {siteId ? 'UTM 推广归因' : '各站点访问排行'}
              </h2>
              {!siteId ? (
                data.siteRanking.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--color-muted-foreground)]">
                    暂无站点访问数据
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                          <th className="pb-2">站点</th>
                          <th className="pb-2 text-right">PV</th>
                          <th className="pb-2 text-right">UV</th>
                          <th className="pb-2 text-right">会话</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-border)]">
                        {data.siteRanking.map((s) => (
                          <tr
                            key={s.siteId}
                            className="cursor-pointer hover:bg-[var(--color-background)]"
                            onClick={() => onSiteChange(String(s.siteId))}
                          >
                            <td className="py-2">
                              <span className="font-medium">{s.nameZh ?? s.domain}</span>
                              <span className="ml-2 font-data text-xs text-[var(--color-muted-foreground)]">
                                {s.domain}
                              </span>
                            </td>
                            <td className="py-2 text-right font-data text-xs">{formatNum(s.pv)}</td>
                            <td className="py-2 text-right font-data text-xs">{formatNum(s.uv)}</td>
                            <td className="py-2 text-right font-data text-xs text-[var(--color-muted-foreground)]">
                              {formatNum(s.sessions)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : data.utmSources.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--color-muted-foreground)]">
                  当前站点暂无带 utm_source 的访问记录
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                        <th className="pb-2">utm_source</th>
                        <th className="pb-2">utm_campaign</th>
                        <th className="pb-2 text-right">访问次数</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {data.utmSources.map((u, idx) => (
                        <tr key={`${u.source}-${u.campaign ?? ''}-${idx}`}>
                          <td className="py-2 font-data text-xs">{u.source}</td>
                          <td className="py-2 font-data text-xs text-[var(--color-muted-foreground)]">
                            {u.campaign ?? '—'}
                          </td>
                          <td className="py-2 text-right font-data text-xs">
                            {formatNum(u.count)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}

      {/* 访问明细日志抽屉 */}
      <Drawer
        open={logsOpen}
        onClose={() => setLogsOpen(false)}
        title="前台页面访问日志"
        width="xl"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <Input
              placeholder="筛选路径（如 /download）"
              value={logPath}
              onChange={(e) => {
                setLogPath(e.target.value);
                setLogsPage(1);
              }}
            />
            <Input
              placeholder="筛选 IP"
              value={logIp}
              onChange={(e) => {
                setLogIp(e.target.value);
                setLogsPage(1);
              }}
            />
            <Select
              value={logSource}
              onChange={(e) => {
                setLogSource(e.target.value);
                setLogsPage(1);
              }}
              options={[
                { value: '', label: '全部来源' },
                { value: 'direct', label: '直接访问' },
                { value: 'search', label: '搜索引擎' },
                { value: 'external', label: '外部链接' },
                { value: 'internal', label: '站内' },
              ]}
            />
            <Select
              value={logDevice}
              onChange={(e) => {
                setLogDevice(e.target.value);
                setLogsPage(1);
              }}
              options={[
                { value: '', label: '全部设备' },
                { value: 'desktop', label: '电脑' },
                { value: 'mobile', label: '手机' },
                { value: 'tablet', label: '平板' },
              ]}
            />
          </div>

          {logsLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} variant="rect" height="2.5rem" />
              ))}
            </div>
          ) : logs.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">
              暂无匹配的访问记录
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] text-[var(--color-muted-foreground)]">
                    <th className="pb-2 pr-3">时间</th>
                    <th className="pb-2 pr-3">站点 / 路径</th>
                    <th className="pb-2 pr-3">来源</th>
                    <th className="pb-2 pr-3">终端</th>
                    <th className="pb-2 pr-3">地区</th>
                    <th className="pb-2">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="whitespace-nowrap py-2 pr-3 font-data text-[var(--color-muted-foreground)]">
                        {formatDateTime(l.createdAt)}
                      </td>
                      <td className="max-w-[240px] py-2 pr-3">
                        <p className="truncate font-data font-medium text-[var(--color-foreground)]">
                          {l.path}
                        </p>
                        <p className="truncate text-[11px] text-[var(--color-muted-foreground)]">
                          {l.domain}
                          {l.isNewVisitor ? ' · 新访客' : ''}
                          {l.isMember ? ' · 已登录' : ''}
                        </p>
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant="default">
                          {l.searchEngine ?? SOURCE_META[l.sourceType]?.label ?? l.sourceType}
                        </Badge>
                        {l.referrerHost && (
                          <p className="mt-0.5 max-w-[140px] truncate text-[11px] text-[var(--color-muted-foreground)]">
                            {l.referrerHost}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3">
                        {DEVICE_LABEL[l.device] ?? l.device} · {l.browser} / {l.os}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-[var(--color-muted-foreground)]">
                        {[l.country, l.city].filter(Boolean).join(' ') || '未知'}
                      </td>
                      <td className="whitespace-nowrap py-2">
                        <IpBadge text={l.ip} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {logsTotal > 20 && (
            <Pagination
              current={logsPage}
              total={logsTotal}
              pageSize={20}
              onChange={setLogsPage}
            />
          )}
        </div>
      </Drawer>
    </div>
  );
}
