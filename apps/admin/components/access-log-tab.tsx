'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Card, Drawer, EmptyState, Input, Pagination, Select, Skeleton, Tabs, Table, type Column } from '@cncopy/ui';
import { apiGet, useApi } from '@/lib/api-client';
import {
  cacheModeLabel,
  cacheModeTone,
  channelLabel,
  channelTone,
  deviceLabel,
  deviceTone,
  formatBytes,
  outcomeLabel,
  outcomeTone,
} from '@/lib/presentation';
import { rangeToParams, type RangeKey } from '@/lib/time-range';
import { IpBadge } from '@/components/IpBadge';
import { RangeChips } from '@/components/RangeChips';

type AccessType = 'download' | 'redirect';

interface DownloadLog {
  id: number;
  site_id: number;
  domain: string;
  name_zh: string | null;
  asset_id: number;
  started_at: string;
  completed_at: string | null;
  outcome: string | null;
  ip_hash: string | null;
  country: string | null;
  city: string | null;
  asn_org: string | null;
  user_agent_class: string | null;
  cache_mode: string | null;
  bytes_sent: number;
  origin_bytes: number;
  cache_hit_bytes: number;
  request_count: number;
  range_count: number;
  created_at: string;
}

interface RedirectLog {
  id: number;
  site_id: number;
  domain: string;
  name_zh: string | null;
  channel: string;
  ip_hash: string | null;
  country: string | null;
  referrer: string | null;
  bytes_sent: number;
  cache_status: string | null;
  created_at: string;
}

interface SiteOption {
  id: number;
  domain: string;
  name_zh: string | null;
}

interface ListResult<T> {
  type: string;
  logs: T[];
  total: number;
  page: number;
  pageSize: number;
}

const PAGE_SIZE = 20;

const OUTCOME_OPTIONS = [
  { value: '', label: '全部结果' },
  { value: 'success', label: '成功' },
  { value: 'CLIENT_ABORT', label: '客户端中断' },
  { value: 'UPSTREAM_ERROR', label: '上游错误' },
  { value: 'DIGEST_FAIL', label: '校验失败' },
  { value: 'WAITER_TIMEOUT', label: '等待超时' },
  { value: 'INTERNAL', label: '内部错误' },
];

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function siteLabel(s: { domain: string; name_zh: string | null }): string {
  return s.name_zh ? `${s.name_zh}（${s.domain}）` : s.domain;
}

function locationOf(country: string | null, city: string | null): string {
  if (!country) return '—';
  return city ? `${country} · ${city}` : country;
}

export function AccessLogTab() {
  const [type, setType] = useState<AccessType>('download');
  const [downloads, setDownloads] = useState<DownloadLog[]>([]);
  const [redirects, setRedirects] = useState<RedirectLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [siteId, setSiteId] = useState('');
  const [outcome, setOutcome] = useState('');
  const [query, setQuery] = useState('');
  const [range, setRange] = useState<RangeKey>('24h');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<DownloadLog | RedirectLog | null>(null);

  const sitesApi = useApi<{ sites: SiteOption[] }>(() => apiGet('/api/sites', { toast: false }), []);
  const sites = sitesApi.data?.sites ?? [];

  const siteOptions = useMemo(
    () => [
      { value: '', label: '全部站点' },
      ...sites.map((s) => ({ value: String(s.id), label: siteLabel(s) })),
    ],
    [sites],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('type', type);
      params.set('page', String(page));
      params.set('pageSize', String(PAGE_SIZE));
      if (siteId) params.set('site_id', siteId);
      if (query.trim()) params.set('query', query.trim());
      if (type === 'download' && outcome) params.set('outcome', outcome);
      const rp = rangeToParams(range);
      if (rp.from) params.set('from', rp.from);
      if (rp.to) params.set('to', rp.to);

      if (type === 'download') {
        const data = await apiGet<ListResult<DownloadLog>>(`/api/access-logs?${params.toString()}`, { toast: false });
        setDownloads(data.logs ?? []);
        setTotal(data.total ?? 0);
      } else {
        const data = await apiGet<ListResult<RedirectLog>>(`/api/access-logs?${params.toString()}`, { toast: false });
        setRedirects(data.logs ?? []);
        setTotal(data.total ?? 0);
      }
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }, [type, page, siteId, outcome, query, range]);

  useEffect(() => {
    void load();
  }, [load]);

  function switchType(t: AccessType) {
    setType(t);
    setPage(1);
    setSelected(null);
  }

  function resetToFirst() {
    setPage(1);
  }

  const downloadColumns: Column<DownloadLog>[] = [
    { key: 'created_at', header: '时间', render: (l) => <span className="whitespace-nowrap text-xs text-[var(--color-muted-foreground)]">{formatTime(l.created_at)}</span> },
    { key: 'domain', header: '站点', render: (l) => <span className="text-sm">{siteLabel(l)}</span> },
    { key: 'ip_hash', header: 'IP', render: (l) => <IpBadge text={l.ip_hash} truncate /> },
    { key: 'location', header: '位置', render: (l) => <span className="text-sm text-[var(--color-muted-foreground)]">{locationOf(l.country, l.city)}</span> },
    { key: 'device', header: '设备', render: (l) => <Badge variant={deviceTone(l.user_agent_class)}>{deviceLabel(l.user_agent_class)}</Badge> },
    { key: 'bytes', header: '流量', render: (l) => <span className="font-mono text-xs">{formatBytes(l.bytes_sent)}</span> },
    { key: 'outcome', header: '结果', render: (l) => <Badge variant={outcomeTone(l.outcome)}>{outcomeLabel(l.outcome)}</Badge> },
  ];

  const redirectColumns: Column<RedirectLog>[] = [
    { key: 'created_at', header: '时间', render: (l) => <span className="whitespace-nowrap text-xs text-[var(--color-muted-foreground)]">{formatTime(l.created_at)}</span> },
    { key: 'domain', header: '站点', render: (l) => <span className="text-sm">{siteLabel(l)}</span> },
    { key: 'channel', header: '渠道', render: (l) => <Badge variant={channelTone(l.channel)}>{channelLabel(l.channel)}</Badge> },
    { key: 'ip_hash', header: 'IP', render: (l) => <IpBadge text={l.ip_hash} truncate /> },
    { key: 'country', header: '位置', render: (l) => <span className="text-sm text-[var(--color-muted-foreground)]">{l.country || '—'}</span> },
    { key: 'referrer', header: '来源', render: (l) => <span className="text-xs text-[var(--color-muted-foreground)]">{l.referrer || '—'}</span> },
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={siteId} onChange={(e) => { setSiteId(e.target.value); resetToFirst(); }} options={siteOptions} />
          {type === 'download' && (
            <Select value={outcome} onChange={(e) => { setOutcome(e.target.value); resetToFirst(); }} options={OUTCOME_OPTIONS} />
          )}
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={type === 'download' ? '搜索国家 / 城市 / 运营商' : '搜索渠道 / 来源'} className="w-56" />
        </div>
      </div>

      <div className="mb-4">
        <RangeChips value={range} onChange={(r) => { setRange(r); resetToFirst(); }} />
      </div>

      <div className="mb-4">
        <Tabs
          items={[
            { key: 'download', label: '下载会话' },
            { key: 'redirect', label: '跳转 / 点击' },
          ]}
          activeKey={type}
          onChange={(k) => switchType(k as AccessType)}
        />
      </div>

      <Card>
        {loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} variant="rect" height="3rem" />
            ))}
          </div>
        ) : (type === 'download' ? downloads.length : redirects.length) === 0 ? (
          <EmptyState title="暂无访问记录" description="调整筛选条件或时间范围试试" />
        ) : type === 'download' ? (
          <Table columns={downloadColumns} data={downloads} rowKey={(l) => `d${l.id}`} onRowClick={(l) => setSelected(l)} />
        ) : (
          <Table columns={redirectColumns} data={redirects} rowKey={(l) => `r${l.id}`} onRowClick={(l) => setSelected(l)} />
        )}

        {!loading && total > PAGE_SIZE && (
          <div className="border-t border-[var(--color-border)] p-4">
            <Pagination current={page} total={total} pageSize={PAGE_SIZE} onChange={setPage} />
          </div>
        )}
      </Card>

      <Drawer open={!!selected} onClose={() => setSelected(null)} title="访问详情" width="md">
        {selected && type === 'download' && <DownloadDetail log={selected as DownloadLog} />}
        {selected && type === 'redirect' && <RedirectDetail log={selected as RedirectLog} />}
      </Drawer>
    </div>
  );
}

function DownloadDetail({ log }: { log: DownloadLog }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={outcomeTone(log.outcome)}>{outcomeLabel(log.outcome)}</Badge>
        <Badge variant={cacheModeTone(log.cache_mode)}>{cacheModeLabel(log.cache_mode)}</Badge>
      </div>

      <dl className="space-y-2.5 text-sm">
        <Row label="时间" value={formatTime(log.created_at)} />
        <Row label="站点" value={siteLabel(log)} />
        <Row label="IP" value={<IpBadge text={log.ip_hash} />} />
        <Row label="位置" value={`${locationOf(log.country, log.city)}${log.asn_org ? ` · ${log.asn_org}` : ''}`} />
        <Row label="设备" value={deviceLabel(log.user_agent_class)} />
        <Row label="下载流量" value={formatBytes(log.bytes_sent)} />
        <Row label="回源流量" value={formatBytes(log.origin_bytes)} />
        <Row label="缓存命中" value={formatBytes(log.cache_hit_bytes)} />
        <Row label="请求次数" value={String(log.request_count)} />
        <Row label="Range 次数" value={String(log.range_count)} />
        <Row label="开始时间" value={formatTime(log.started_at)} />
        <Row label="完成时间" value={formatTime(log.completed_at)} />
      </dl>
    </div>
  );
}

function RedirectDetail({ log }: { log: RedirectLog }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={channelTone(log.channel)}>{channelLabel(log.channel)}</Badge>
      </div>

      <dl className="space-y-2.5 text-sm">
        <Row label="时间" value={formatTime(log.created_at)} />
        <Row label="站点" value={siteLabel(log)} />
        <Row label="IP" value={<IpBadge text={log.ip_hash} />} />
        <Row label="位置" value={log.country || '—'} />
        <Row label="来源" value={log.referrer || '—'} />
        <Row label="流量" value={formatBytes(log.bytes_sent)} />
        <Row label="缓存" value={log.cache_status || '—'} />
      </dl>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex">
      <dt className="w-24 shrink-0 text-[var(--color-muted-foreground)]">{label}</dt>
      <dd className="break-all">{value}</dd>
    </div>
  );
}
