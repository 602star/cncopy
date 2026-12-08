'use client';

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
import { Badge, Button, Card, Select, Skeleton } from '@cncopy/ui';
import { apiGet } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { SegmentedControl } from '../_components/SegmentedControl';

interface TrendRow { date: string; count: number; }
interface ChannelRow { channel: string; count: number; }
interface CacheModeRow { cache_mode: string | null; count: number; }
interface TopAssetRow { asset_id: number; name: string; count: number; }
interface OutcomeRow { outcome: string | null; count: number; }
interface DeviceRow { user_agent_class: string | null; count: number; }
interface CountryRow { country: string | null; count: number; }
interface CityRow { city: string | null; count: number; }
interface AsnOrgRow { asn_org: string | null; count: number; }
interface ReferrerRow { referrer: string | null; count: number; }

interface RedeemChannelRow {
  channel: string;
  totalCodes: number;
  redeemedCodes: number;
  totalUses: number;
  redeemRate: number;
  bytesSent: number;
  avgBytesPerRedeemed: number;
}

interface StatsData {
  downloads: { total: number; completed: number; bytesSent: number; originBytes: number; cacheHitBytes: number; uniqueVisitors: number };
  trend: TrendRow[];
  outcomes: OutcomeRow[];
  resume: { total: number; resumed: number };
  redeem: { total: number; viaCode: number };
  redeemChannels?: RedeemChannelRow[];
  freeDirect?: { grants: number; uniqueVisitors: number };
  deviceTypes: DeviceRow[];
  countries: CountryRow[];
  cities: CityRow[];
  asnOrgs: AsnOrgRow[];
  referrers: ReferrerRow[];
  ads: { total: number; views: number; clicks: number; viewable: number; rendered: number };
  redirectChannels: ChannelRow[];
  cacheModes: CacheModeRow[];
  hitRate: { total: number; hits: number };
  topAssets: TopAssetRow[];
}

interface SiteOption { id: number; domain: string; name_zh: string | null; }

const RANGES = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部' },
];

const CHANNEL_LABEL: Record<string, string> = {
  github: 'GitHub 直链',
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
  success: '成功',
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

function exportCsv(data: StatsData, sites: SiteOption[], siteId: string) {
  const siteLabel = sites.find((s) => String(s.id) === siteId)?.domain ?? '全部站点';
  const lines: string[] = [];
  lines.push(`统计范围,${siteLabel}`);
  lines.push('指标,值');
  lines.push(`下载总数,${data.downloads.total}`);
  lines.push(`独立访客,${data.downloads.uniqueVisitors}`);
  lines.push(`完成下载,${data.downloads.completed}`);
  lines.push(`发送字节,${data.downloads.bytesSent}`);
  lines.push(`缓存节省字节,${data.downloads.cacheHitBytes}`);
  lines.push(`回源字节,${data.downloads.originBytes}`);
  lines.push(`完成率,${data.downloads.total ? ((data.downloads.completed / data.downloads.total) * 100).toFixed(1) : '0.0'}%`);
  lines.push(`断点续传使用率,${data.resume.total ? ((data.resume.resumed / data.resume.total) * 100).toFixed(1) : '0.0'}%`);
  lines.push(`兑换码下载转化率,${data.redeem.total ? ((data.redeem.viaCode / data.redeem.total) * 100).toFixed(1) : '0.0'}%`);
  lines.push(`广告曝光,${data.ads.views}`);
  lines.push(`广告点击,${data.ads.clicks}`);
  lines.push('');
  lines.push('下载结果,会话数');
  for (const o of data.outcomes) lines.push(`${OUTCOME_LABEL[o.outcome ?? ''] ?? o.outcome ?? '未知'},${o.count}`);
  lines.push('');
  lines.push('设备类型,会话数');
  for (const d of data.deviceTypes) lines.push(`${UA_LABEL[d.user_agent_class ?? ''] ?? d.user_agent_class ?? '未知'},${d.count}`);
  lines.push('');
  lines.push('国家/地区,会话数');
  for (const c of data.countries) lines.push(`${c.country ?? '未知'},${c.count}`);
  lines.push('');
  lines.push('城市,会话数');
  for (const c of data.cities) lines.push(`${c.city ?? '未知'},${c.count}`);
  lines.push('');
  lines.push('运营商/ASN,会话数');
  for (const a of data.asnOrgs) lines.push(`${a.asn_org ?? '未知'},${a.count}`);
  lines.push('');
  lines.push('来源域名,次数');
  for (const r of data.referrers) lines.push(`${r.referrer ?? '未知'},${r.count}`);
  lines.push('');
  lines.push('日期,下载量');
  for (const t of data.trend) lines.push(`${t.date},${t.count}`);
  lines.push('');
  lines.push('渠道,次数');
  const channelMap = new Map<string, number>();
  for (const c of data.redirectChannels) {
    const main = mainChannelOf(c.channel);
    channelMap.set(main, (channelMap.get(main) ?? 0) + c.count);
  }
  for (const [channel, count] of channelMap) lines.push(`${CHANNEL_LABEL[channel] ?? channel},${count}`);
  lines.push('');
  lines.push('网盘供应商,跳转次数');
  const panMap = new Map<string, number>();
  for (const c of data.redirectChannels) {
    if (!c.channel.startsWith('pan:')) continue;
    const provider = c.channel.slice(4);
    panMap.set(provider, (panMap.get(provider) ?? 0) + c.count);
  }
  for (const [provider, count] of [...panMap.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`${PAN_LABEL[provider] ?? provider},${count}`);
  }
  for (const m of data.cacheModes) lines.push(`直链-${CACHE_LABEL[m.cache_mode ?? ''] ?? m.cache_mode ?? '未知'},${m.count}`);
  lines.push('');
  lines.push('Top 资产,下载量');
  for (const a of data.topAssets) lines.push(`"${a.name}",${a.count}`);

  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `stats-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function StatsPage() {
  const [range, setRange] = useState('7d');
  const [siteId, setSiteId] = useState('');
  const [sites, setSites] = useState<SiteOption[]>([]);
  const [data, setData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiGet<{ sites: SiteOption[] }>('/api/sites', { toast: false })
      .then((d) => setSites(d.sites ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ range });
    if (siteId) params.set('site_id', siteId);
    apiGet<StatsData>(`/api/stats?${params.toString()}`, { toast: false })
      .then((d) => {
        if (active) setData(d);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, siteId]);

  // 主渠道分布:将 pan:QUARK 等细分归并为「网盘」,redeem_fail:* 归并为「兑换失败」。
  const channelData = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.redirectChannels ?? []) {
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
    <div className="animate-fade-in">
      <PageHeader
        title="数据统计"
        description="下载 / 广告 / 渠道分布指标"
        actions={
          <>
            <SegmentedControl
              options={RANGES.map((r) => ({ value: r.value, label: r.label }))}
              value={range}
              onChange={setRange}
            />
            <Select value={siteId} onChange={(e) => setSiteId(e.target.value)} options={[{ value: '', label: '全部站点' }, ...sites.map((s) => ({ value: String(s.id), label: `${s.name_zh ?? s.domain}` }))]} />
            <Button variant="secondary" onClick={() => data && exportCsv(data, sites, siteId)}>导出 CSV</Button>
          </>
        }
      />

      {loading || !data ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (<Card key={i}><Skeleton variant="text" width="4rem" /><Skeleton variant="title" width="3rem" height="1.75rem" /></Card>))}
          </div>
          <Card><Skeleton variant="rect" height="15rem" /></Card>
        </div>
      ) : (
        <>
          {/* 下载总览 */}
          <div className="mb-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">下载会话</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{data.downloads.total}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">独立访客</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{data.downloads.uniqueVisitors}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">完成下载</p><p className="mt-1 text-2xl font-bold text-[var(--color-success)]">{data.downloads.completed}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">发送字节</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{formatBytes(data.downloads.bytesSent)}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">缓存节省</p><p className="mt-1 text-2xl font-bold text-[var(--color-primary)]">{formatBytes(data.downloads.cacheHitBytes)}</p></Card>
            <Card><p className="text-sm text-[var(--color-muted-foreground)]">回源字节</p><p className="mt-1 text-2xl font-bold text-[var(--color-foreground)]">{formatBytes(data.downloads.originBytes)}</p></Card>
          </div>

          {/* 趋势图 */}
          <Card className="mb-6">
            <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">每日下载趋势</h2>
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
                  <Area type="monotone" dataKey="count" name="下载量" stroke="#2563eb" fill="url(#trendFill)" />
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
                    <Bar dataKey="value" name="会话数" fill="#10b981" radius={[0, 4, 4, 0]}>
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
                    <span className="text-[var(--color-muted-foreground)]">完成率</span>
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
                    <span className="text-[var(--color-muted-foreground)]">兑换码下载转化</span>
                    <span className="font-semibold text-[var(--color-foreground)]">{data.redeem.total ? ((data.redeem.viaCode / data.redeem.total) * 100).toFixed(1) : '0.0'}%</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-[var(--color-background)]">
                    <div className="h-2 rounded-full bg-[var(--color-warning)]" style={{ width: `${data.redeem.total ? Math.min(100, (data.redeem.viaCode / data.redeem.total) * 100) : 0}%` }} />
                  </div>
                </div>
                <p className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted-foreground)]">
                  完成 {data.downloads.completed}/{data.downloads.total} · 续传 {data.resume.resumed}/{data.resume.total} · 兑换下载 {data.redeem.viaCode}/{data.redeem.total}
                </p>
              </div>
            </Card>
          </div>

          <div className="mb-6 grid gap-4 lg:grid-cols-2">
            {/* 渠道分布 */}
            <Card>
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">渠道分布</h2>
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
                    <Bar dataKey="value" name="会话数" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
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
                    <Bar dataKey="value" name="会话数" fill="#ec4899" radius={[0, 4, 4, 0]} />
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
                    <Bar dataKey="value" name="会话数" fill="#f59e0b" radius={[0, 4, 4, 0]} />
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
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">来源域名</h2>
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
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">兑换码渠道 ROI</h2>
              {!data.redeemChannels || data.redeemChannels.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--color-muted-foreground)]">暂无兑换码批次数据</p>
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
              <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">免费直链体验与转化</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">免费直链领取</p>
                  <p className="text-xl font-bold text-[var(--color-foreground)]">{data.freeDirect?.grants ?? 0}</p>
                </div>
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">独立体验访客</p>
                  <p className="text-xl font-bold text-[var(--color-foreground)]">{data.freeDirect?.uniqueVisitors ?? 0}</p>
                </div>
                <div>
                  <p className="text-xs text-[var(--color-muted-foreground)]">兑换码下载会话</p>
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
    </div>
  );
}
