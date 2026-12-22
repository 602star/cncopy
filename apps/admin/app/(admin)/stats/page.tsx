'use client';

import { ResourceSelect } from '@/components/ResourceSelect';
import { useSiteDirectory } from '@/lib/use-site-directory';

import { rankSites, type Metric } from '@/lib/site-ranking';
import SiteRanking from '@/components/SiteRanking';
import ConversionAnalytics from '@/components/ConversionAnalytics';
import type { readStats } from '@/lib/stats';
import { statsCsv } from '@/lib/stats-csv';

import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge, Button, Card, Skeleton, Input } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { SegmentedControl } from '../_components/SegmentedControl';
import { VisitAnalyticsTab } from './VisitAnalyticsTab';

type StatsData = ReturnType<typeof readStats>;

interface SiteOption { id: number; domain: string; name_zh: string | null; }

const RANGES = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部' },
  { value: 'custom', label: '自定义' },
];

const CHANNEL_LABEL: Record<string, string> = {
  github: 'GitHub 跳转',
  free_direct: '免费直链领取',
  direct: '直链请求',
  free_direct_fail: '免费领取失败',
  pan: '网盘',
  redeem_success: '兑换成功',
  redeem_fail: '兑换失败',
};

/** 网盘供应商 → 中文名(与 @cncopy/shared 的 PAN_PROVIDER_LABELS 保持一致)。 */
const PAN_LABEL: Record<string, string> = {
  QUARK: '夸克网盘',
  BAIDU: '百度网盘',
  ALIYUN: '阿里云盘',
  UC: 'UC网盘',
  GUANGYA: '光鸭云盘',
  XUNLEI: '迅雷网盘',
  WUKONG: '悟空网盘',
  TERABOX: '百度网盘国际版',
  OTHER: '其他网盘',
  NONE: '网盘',
};

/** 将事件 channel 归一化为主渠道(github / pan / redeem_success / redeem_fail)。 */
function mainChannelOf(raw: string): string {
  if (raw === 'github') return 'github';
  if (raw.startsWith('pan:')) return 'pan';
  if (raw.startsWith('redeem_success')) return 'redeem_success';
  if (raw.startsWith('redeem_fail')) return 'redeem_fail';
  if (raw.startsWith('free_direct_fail')) return 'free_direct_fail';
  return raw;
}

const CACHE_LABEL: Record<string, string> = {
  LOCAL: '本地直链',
  HIT: '缓存命中',
  MISS: '回源',
  BYPASS: '透传',
  PARTIAL: '边下边传',
};

/** 下载结果 outcome → 中文(与 gateway 取值一致)。 */
const OUTCOME_LABEL: Record<string, string> = {
  success: '请求成功',
  CLIENT_ABORT: '客户端中断',
  UPSTREAM_ERROR: '上游错误',
  DIGEST_FAIL: '校验失败',
  WAITER_TIMEOUT: '等待超时',
};

/** 设备/客户端类型 → 中文。 */
const UA_LABEL: Record<string, string> = {
  desktop: '桌面端',
  mobile: '移动端',
  bot: '爬虫',
  other: '其他',
};

const PIE_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16'];

function formatBytes(n: number): string {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function exportCsv(data: StatsData, sites: SiteOption[]) {
  const siteLabel = sites.find((s) => s.id === data.scope.siteId)?.domain ?? (data.scope.siteId === null ? '全部站点' : `站点 #${data.scope.siteId}`);
  const blob = new Blob([statsCsv(data, siteLabel)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `stats-${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function StatsPage() {
  const [range, setRange] = useState('7d');
  const [siteId, setSiteId] = useState('');
  const directory = useSiteDirectory();
  const sites = directory.data?.sites ?? [];
  const [rawData, setData] = useState<StatsData | null>(null);
  const [metric, setMetric] = useState<Metric>('fullTransfers');
  const data = useMemo(() => rawData && ({
    ...rawData,
    siteRanking: rankSites(rawData.siteRanking, metric),
  }), [rawData, metric]);
  const [activeTab, setActiveTab] = useState<'visits' | 'downloads'>('visits');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [customFrom, setCustomFrom] = useState(() => new Date(Date.now() - 6 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));
  const [customTo, setCustomTo] = useState(() => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }));

  useEffect(() => {
    if (activeTab !== 'downloads') return;
    let active = true;
    setLoading(true);
    setError(null);
    setData(null);
    const params = new URLSearchParams({ range });
    if (siteId) params.set('site_id', siteId);
    if (range === 'custom') { params.set('from', customFrom); params.set('to', customTo); }
    apiGet<StatsData>(`/api/stats?${params.toString()}`, { toast: false })
      .then((d) => {
        if (active) setData(d);
      })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : '统计数据加载失败'); })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, range, siteId, customFrom, customTo, reload]);

  // 主渠道分布:将 pan:QUARK 等细分归并为「网盘」,redeem_fail:* 归并为「兑换失败」。
  const channelData = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.redirectChannels ?? []) {
      if (c.channel !== 'github' && c.channel !== 'pan' && !c.channel.startsWith('pan:')) continue;
      const main = mainChannelOf(c.channel);
      map.set(main, (map.get(main) ?? 0) + c.count);
    }
    return [...map.entries()].map(([channel, value]) => ({
      name: CHANNEL_LABEL[channel] ?? channel,
      value,
    }));
  }, [data]);

  // 网盘供应商细分:仅提取 pan:* 事件,按 provider 聚合。
  const panData = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.redirectChannels ?? []) {
      if (!c.channel.startsWith('pan:')) continue;
      const provider = c.channel.slice(4);
      map.set(provider, (map.get(provider) ?? 0) + c.count);
    }
    return [...map.entries()]
      .map(([provider, value]) => ({ name: PAN_LABEL[provider] ?? provider, value }))
      .sort((a, b) => b.value - a.value);
  }, [data]);
  const cacheData = useMemo(
    () =>
      (data?.cacheModes ?? [])
        .filter((m) => m.cache_mode)
        .map((m) => ({ name: CACHE_LABEL[m.cache_mode as string] ?? (m.cache_mode as string), value: m.count })),
    [data],
  );

  // 下载结果分布
  const outcomeData = useMemo(
    () =>
      (data?.outcomes ?? [])
        .filter((o) => o.outcome)
        .map((o) => ({ name: OUTCOME_LABEL[o.outcome as string] ?? (o.outcome as string), value: o.count })),
    [data],
  );

  // 设备类型分布
  const deviceData = useMemo(
    () =>
      (data?.deviceTypes ?? [])
        .filter((d) => d.user_agent_class)
        .map((d) => ({ name: UA_LABEL[d.user_agent_class as string] ?? (d.user_agent_class as string), value: d.count })),
    [data],
  );

  // 国家/地区分布
  const countryData = useMemo(
    () =>
      (data?.countries ?? [])
        .filter((c) => c.country)
        .map((c) => ({ name: c.country as string, value: c.count }))
        .sort((a, b) => b.value - a.value),
    [data],
  );

  // 来源 referrer 分布
  const referrerData = useMemo(
    () =>
      (data?.referrers ?? [])
        .filter((r) => r.referrer)
        .map((r) => ({ name: r.referrer as string, value: r.count }))
        .sort((a, b) => b.value - a.value),
    [data],
  );

  // 城市分布
  const cityData = useMemo(
    () =>
      (data?.cities ?? [])
        .filter((c) => c.city)
        .map((c) => ({ name: c.city as string, value: c.count }))
        .sort((a, b) => b.value - a.value),
    [data],
  );

  // 运营商/ASN 分布
  const asnOrgData = useMemo(
    () =>
      (data?.asnOrgs ?? [])
        .filter((a) => a.asn_org)
        .map((a) => ({ name: a.asn_org as string, value: a.count }))
        .sort((a, b) => b.value - a.value),
    [data],
  );

  return (
    <div>
      <PageHeader
        title={activeTab === 'visits' ? '访问分析' : '数据统计'}
        description={
          activeTab === 'visits'
            ? '前台页面访问量 PV、独立访客 UV、实时活跃、来源与搜索引擎、地区及终端分布'
            : '上海时区 · 下载请求、教程转化、领取后行为与广告指标'
        }
        actions={
          activeTab === 'downloads' ? (
            <>
              <SegmentedControl
                options={RANGES.map((r) => ({ value: r.value, label: r.label }))}
                value={range}
                onChange={setRange}
              />
              <ResourceSelect kind="站点" ariaLabel="筛选站点" placeholder="全部站点" value={siteId} onChange={setSiteId} options={directory.options} />
              <Button variant="secondary" disabled={loading || !data || !!error} onClick={() => data && exportCsv(data, sites)}>导出 CSV</Button>
            </>
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        {(
          [
            ['visits', '访问分析'],
            ['downloads', '下载与转化统计'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === key
                ? 'bg-[var(--color-accent)] text-[var(--color-accent-foreground)] shadow-sm'
                : 'border border-[var(--color-border)] bg-[var(--color-card-background)] text-[var(--color-foreground)] hover:bg-[var(--color-border)]/60'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'visits' ? (
        <VisitAnalyticsTab
          siteId={siteId}
          onSiteChange={setSiteId}
          siteOptions={directory.options}
        />
      ) : (
        <>

      {range === 'custom' && <Card className="mb-4"><div className="flex flex-wrap items-end gap-4"><Input type="date" label="开始日期（上海）" value={customFrom} onChange={event => setCustomFrom(event.target.value)} /><Input type="date" label="结束日期（包含当天）" value={customTo} onChange={event => setCustomTo(event.target.value)} /></div></Card>}
      {data && <p className="mb-4 text-xs text-[var(--color-muted-foreground)]">统计时区：Asia/Shanghai（UTC+8）；近 7 / 30 天均含今日。{data.scope.from ? `起始 ${new Date(data.scope.from).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}` : '全部留存数据'}，截至 {new Date(data.scope.to).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}。</p>}
      {error ? <Card><p role="alert">{error}</p><Button className="mt-3" onClick={() => setReload(value => value + 1)}>重试加载统计</Button></Card> : loading || !data ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (<Card key={i}><Skeleton variant="text" width="4rem" /><Skeleton variant="title" width="3rem" height="1.75rem" /></Card>))}
          </div>
          <Card><Skeleton variant="rect" height="15rem" /></Card>
        </div>
      ) : (
        <>
          <Card className="mb-6">
            <h2 className="font-semibold">邮箱账号与版本提醒</h2>
            <div className="mt-3 flex flex-wrap gap-x-10 gap-y-2 text-sm">
              <span>邮箱账号 <strong>{data.accounts.total}</strong></span>
              <span>订阅稳定版 <strong>{data.accounts.subscribed}</strong></span>
              <span>已绑定下载码 <strong>{data.accounts.bound}</strong></span>
            </div>
            <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">当前数量，只按站点筛选，不受时间范围影响。同一账号绑定多个码只计一次。</p>
          </Card>
          <ConversionAnalytics data={data.conversions} siteNames={Object.fromEntries(sites.map(site => [site.id, site.domain]))} />
          {/* 下载总览 */}
          <div className="mb-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">下载请求</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{data.downloads.total}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">独立来源 IP</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{data.downloads.uniqueVisitors}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">请求成功</p><p className="mt-1 text-2xl font-bold text-[var(--color-success)]">{data.downloads.completed}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">发送字节</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{formatBytes(data.downloads.bytesSent)}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">缓存节省</p><p className="mt-1 text-2xl font-bold text-[var(--color-primary)]">{formatBytes(data.downloads.cacheHitBytes)}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">回源字节</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{formatBytes(data.downloads.originBytes)}</p></Card>
          </div>

          <p className="mb-4 text-xs text-[var(--color-muted-foreground)]">整文件传输成功 {data.downloads.fullTransfers} 次（单次请求完整发送，不含分段请求） · 外部跳转 {data.redirects} 次 · 免费领取 {data.freeDirect.grants} 次 · 兑换成功 {data.redeems.success} 次，失败 {data.redeems.failed} 次。重试和 Range 按请求分别统计，独立 IP 仅供估算访客量。</p>
          <SiteRanking metric={metric} setMetric={setMetric} rows={data.siteRanking} onSelect={setSiteId} formatBytes={formatBytes} />
          {/* 趋势图 */}
          <Card className="mb-6">
            <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">每日下载请求趋势</h2>
            {data.trend.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart data={data.trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.6} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.05} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                  <Tooltip />
                  <Area type="monotone" dataKey="count" name="请求数" stroke="#2563eb" fill="url(#trendFill)" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </Card>

          {/* 下载健康度:结果分布 + 关键指标 */}
          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">下载结果分布</h2>
              {outcomeData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={outcomeData} layout="vertical" margin={{ top: 4, right: 24, left: 24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={80} />
                    <Tooltip />
                    <Bar dataKey="value" name="请求数" fill="#10b981" radius={[0, 4, 4, 0]}>
                      {outcomeData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">下载健康指标</h2>
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[var(--color-muted-foreground)]">请求成功率</span>
                    <span className="font-semibold text-[var(--color-foreground)]">{data.downloads.total ? ((data.downloads.completed / data.downloads.total) * 100).toFixed(1) : '0.0'}%</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-[var(--color-background)]">
                    <div className="h-2 rounded-full bg-[var(--color-success)]" style={{ width: `${data.downloads.total ? Math.min(100, (data.downloads.completed / data.downloads.total) * 100) : 0}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[var(--color-muted-foreground)]">断点续传使用率</span>
                    <span className="font-semibold text-[var(--color-foreground)]">{data.resume.total ? ((data.resume.resumed / data.resume.total) * 100).toFixed(1) : '0.0'}%</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-[var(--color-background)]">
                    <div className="h-2 rounded-full bg-[var(--color-primary)]" style={{ width: `${data.resume.total ? Math.min(100, (data.resume.resumed / data.resume.total) * 100) : 0}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[var(--color-muted-foreground)]">兑换码请求占比</span>
                    <span className="font-semibold text-[var(--color-foreground)]">{data.redeem.total ? ((data.redeem.viaCode / data.redeem.total) * 100).toFixed(1) : '0.0'}%</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-[var(--color-background)]">
                    <div className="h-2 rounded-full bg-[var(--color-warning)]" style={{ width: `${data.redeem.total ? Math.min(100, (data.redeem.viaCode / data.redeem.total) * 100) : 0}%` }} />
                  </div>
                </div>
                <p className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted-foreground)]">
                  请求成功 {data.downloads.completed}/{data.downloads.total} · 续传 {data.resume.resumed}/{data.resume.total} · 兑换下载 {data.redeem.viaCode}/{data.redeem.total}
                </p>
              </div>
            </Card>
          </div>

          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            {/* 渠道分布 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">外部渠道跳转</h2>
              {channelData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <PieChart>
                    <Pie data={channelData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label>
                      {channelData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </Card>

            {/* 缓存模式 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">缓存模式</h2>
              {cacheData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <PieChart>
                    <Pie data={cacheData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={50} outerRadius={80} label>
                      {cacheData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              )}
              {data.hitRate.total > 0 && (
                <p className="mt-3 border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted-foreground)]">
                  缓存命中率：{((data.hitRate.hits / data.hitRate.total) * 100).toFixed(1)}%
                </p>
              )}
            </Card>
          </div>

          {/* 设备类型 + 国家/地区 */}
          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">设备类型</h2>
              {deviceData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <PieChart>
                    <Pie data={deviceData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} label>
                      {deviceData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">国家/地区分布</h2>
              {countryData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">
                  {data.downloads.total === 0 ? '暂无下载数据' : '暂无国家数据(需配置 GEOIP_DB)'}
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={countryData} layout="vertical" margin={{ top: 4, right: 24, left: 24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={48} />
                    <Tooltip />
                    <Bar dataKey="value" name="请求数" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>
          </div>

          {/* 城市分布 + 运营商/ASN */}
          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">城市分布</h2>
              {cityData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">
                  {data.downloads.total === 0 ? '暂无下载数据' : '暂无城市数据(需配置 GEOIP_CITY_DB)'}
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={cityData} layout="vertical" margin={{ top: 4, right: 24, left: 24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={96} />
                    <Tooltip />
                    <Bar dataKey="value" name="请求数" fill="#ec4899" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>

            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">运营商 / ASN</h2>
              {asnOrgData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">
                  {data.downloads.total === 0 ? '暂无下载数据' : '暂无运营商数据(需配置 GEOIP_ASN_DB)'}
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={asnOrgData} layout="vertical" margin={{ top: 4, right: 24, left: 24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={120} />
                    <Tooltip />
                    <Bar dataKey="value" name="请求数" fill="#f59e0b" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>
          </div>

          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            {/* 网盘供应商细分 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">网盘供应商细分</h2>
              {panData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无网盘跳转数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={panData} layout="vertical" margin={{ top: 4, right: 24, left: 24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={96} />
                    <Tooltip />
                    <Bar dataKey="value" name="跳转次数" fill="#2563eb" radius={[0, 4, 4, 0]}>
                      {panData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>

            {/* 来源域名 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">来源页面</h2>
              {referrerData.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart data={referrerData} layout="vertical" margin={{ top: 4, right: 24, left: 24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={120} />
                    <Tooltip />
                    <Bar dataKey="value" name="次数" fill="#06b6d4" radius={[0, 4, 4, 0]}>
                      {referrerData.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>

            {/* Top-N 资产 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">Top 下载资产</h2>
              {data.topAssets.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
              ) : (
                <ul className="space-y-2">
                  {data.topAssets.map((a, i) => (
                    <li key={a.asset_id} className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2 text-sm text-[var(--color-muted-foreground)]">
                        <span className="w-5 shrink-0 text-right text-xs text-[var(--color-muted-foreground)]">{i + 1}</span>
                        <span className="truncate" title={a.name}>{a.name}</span>
                      </span>
                      <Badge variant="info">{a.count}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {/* 广告统计 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">广告指标</h2>
              <div className="grid grid-cols-2 gap-3">
                <div><p className="text-xs text-[var(--color-muted-foreground)]">曝光</p><p className="text-xl font-bold text-[var(--color-foreground)]">{data.ads.views}</p></div>
                <div><p className="text-xs text-[var(--color-muted-foreground)]">点击</p><p className="text-xl font-bold text-[var(--color-foreground)]">{data.ads.clicks}</p></div>
                <div><p className="text-xs text-[var(--color-muted-foreground)]">可见</p><p className="text-xl font-bold text-[var(--color-foreground)]">{data.ads.viewable}</p></div>
                <div><p className="text-xs text-[var(--color-muted-foreground)]">渲染</p><p className="text-xl font-bold text-[var(--color-foreground)]">{data.ads.rendered}</p></div>
              </div>
              {data.ads.views > 0 && (
                <p className="mt-3 border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted-foreground)]">
                  CTR：{((data.ads.clicks / data.ads.views) * 100).toFixed(2)}%
                </p>
              )}
            </Card>

            {/* 兑换码渠道 ROI */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">兑换码发行渠道表现</h2>
              <p className="mb-3 text-xs text-[var(--color-muted-foreground)]">按所选时间内发行的兑换码统计截至期末的核销与流量，不代表财务收益率。</p>
              {!data.redeemChannels || data.redeemChannels.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">所选时间内暂无发行的兑换码</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-[var(--color-muted-foreground)]">
                        <th className="py-1.5 pr-2 font-medium">渠道</th>
                        <th className="py-1.5 px-2 font-medium">已核销/总数</th>
                        <th className="py-1.5 px-2 font-medium">核销率</th>
                        <th className="py-1.5 pl-2 text-right font-medium">单码均流量</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.redeemChannels.map((c) => (
                        <tr key={c.channel} className="border-b border-[var(--color-border)] last:border-b-0">
                          <td className="py-1.5 pr-2 font-medium text-[var(--color-foreground)]">{c.channel}</td>
                          <td className="py-1.5 px-2 text-[var(--color-muted-foreground)]">{c.redeemedCodes}/{c.totalCodes}</td>
                          <td className="py-1.5 px-2">
                            <Badge variant={c.redeemRate >= 0.5 ? 'success' : 'info'}>
                              {(c.redeemRate * 100).toFixed(1)}%
                            </Badge>
                          </td>
                          <td className="py-1.5 pl-2 text-right text-[var(--color-muted-foreground)]">
                            {formatBytes(c.avgBytesPerRedeemed)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* 免费高速直链与转化漏斗 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">领取与渠道概览</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">免费直链领取</p>
                  <p className="text-xl font-bold text-[var(--color-foreground)]">{data.freeDirect?.grants ?? 0}</p>
                </div>
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">体验浏览器</p>
                  <p className="text-xl font-bold text-[var(--color-foreground)]">{data.freeDirect?.uniqueVisitors ?? 0}</p>
                </div>
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">兑换码请求数</p>
                  <p className="text-xl font-bold text-[var(--color-foreground)]">{data.redeem.viaCode}</p>
                </div>
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">网盘分流点击</p>
                  <p className="text-xl font-bold text-[var(--color-foreground)]">
                    {data.redirectChannels.filter((c) => c.channel === 'pan' || c.channel.startsWith('pan:')).reduce((s, c) => s + c.count, 0)}
                  </p>
                </div>
              </div>
            </Card>
          </div>
        </>
      )}
        </>
      )}
    </div>
  );
}
