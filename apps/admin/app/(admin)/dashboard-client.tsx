'use client';
import { DemoSiteCard } from './_components/DemoSiteCard';
import { useDeployment } from '@/components/DeploymentContext';
import { siteOrigin } from '@/lib/deployment';
import { Work, type FleetWorkResult } from './fleet/Work';

import { Card, Badge, Skeleton, Table, type Column } from '@cncopy/ui';
import { apiGet, apiPatch, useApi } from '@/lib/api-client';
import {
  SearchIcon,
  TrendingIcon,
  HardDriveIcon,
  AlertIcon,
  BanIcon,
  CheckCircleIcon,
  RefreshIcon,
} from './_components/icons';

interface SiteHealth {
  id: number; domain: string; name_zh: string | null; brand_name: string | null;
  status: string; project_name: string | null; project_status: string | null;
  last_sync_at: string | null; sync_status: string | null; consecutive_failures: number;
  last_error: string | null; release_count: number; sync_ok: boolean; sync_label: string; has_releases: boolean;
  issues?: Array<{ label: string; href: string }>;
}

interface SyncError {
  id: number; key: string; name: string; github_owner: string | null;
  github_repo: string | null; sync_status: string | null; consecutive_failures: number;
  last_error: string | null; last_sync_at: string | null;
}

interface ChannelStat { channel: string; n: number; total_bytes: number; }

interface SiteDownloadStat {
  site_id: number;
  domain: string | null;
  name_zh: string | null;
  brand_name: string | null;
  n: number;
}

interface NodeStatus {
  id: number; node_id: string; name: string; endpoint: string; region: string;
  enabled: boolean; last_heartbeat: string | null; healthy: boolean | null;
  disk_usage: number | null; bandwidth_usage: number | null; cache_hit_ratio: number | null;
  cpu_percent: number | null; memory_bytes: number | null;
  active_connections: number;
}

interface ServiceUsage {
  service: string;
  pid: number | null;
  cpuPercent: number | null;
  memoryBytes: number | null;
  heapUsedBytes: number | null;
  heapTotalBytes: number | null;
  eventLoopLagMs: number | null;
  uptimeSeconds: number | null;
  reportedAt: string;
}

export interface DashboardData {
  demoSite: { name: string } | null;
  overview: { projects: number; sites: number; releases: number; disabled_sites: number };
  site_health: SiteHealth[];
  todos: { feedback: { id: number; domain: string; target: string; reason: string; reports: number; updated_at: string }[]; pending_pan: number; outdated_pan: number; sync_errors: SyncError[]; disabled_sites: number };
  today: { redirects: number; free_grants: number; downloads: { total: number; completed: number; full_transfers: number; by_channel: ChannelStat[]; by_site: SiteDownloadStat[]; total_bytes: number }; redeems: { total: number; success: number; failed: number; active_batches: number }; ads: { impressions: number; clicks: number; viewable: number; ctr: string } };
  nodes: NodeStatus[];
  services: ServiceUsage[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTime(ts: string | null): string {
  if (!ts) return '—';
  const diff = Date.now() - new Date(ts).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

/** 上报超过 3 分钟未更新 = 该服务可能已停报。 */
function reportedStale(ts: string): boolean {
  const diff = Date.now() - new Date(ts).getTime();
  return !Number.isFinite(diff) || diff > 180_000;
}

/** 秒 → 可读运行时长。 */
function formatUptime(seconds: number | null): string {
  if (seconds == null) return '—';
  if (seconds < 60) return `${Math.floor(seconds)} 秒`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时`;
  return `${Math.floor(hours / 24)} 天`;
}

/** CPU 占用着色：与网关节点同一套阈值（60/80）。 */
function cpuClass(pct: number): string {
  if (pct >= 80) return 'text-[var(--color-danger)]';
  if (pct >= 60) return 'text-[var(--color-warning)]';
  return 'text-[var(--color-foreground)]';
}

/** 档案式统计卡:等宽数字 + 细分隔线 + 主色竖条。 */
function StatCard({ label, value, sub, trend }: { label: string; value: string | number; sub?: string; trend?: 'up' | 'down' }) {
  return (
    <div className="border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
      <p className="font-data text-xs font-medium uppercase tracking-wider text-[var(--color-muted-foreground)]">
        {label}
      </p>
      <div className="mt-2 flex items-baseline gap-2">
        <p className="font-data text-3xl font-bold text-[var(--color-foreground)]">{value}</p>
        {trend && (
          <span className={`font-data text-xs ${trend === 'up' ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}`}>
            {trend === 'up' ? '↑' : '↓'}
          </span>
        )}
      </div>
      {sub && <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">{sub}</p>}
    </div>
  );
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  const color = value > 0.8 ? 'bg-[var(--color-danger)]' : value > 0.6 ? 'bg-[var(--color-warning)]' : 'bg-[var(--color-success)]';
  return (
    <div className="h-1.5 w-full rounded-full bg-[var(--color-border)]">
      <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** 档案式区块标题:主色竖条 + 标题。 */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-[var(--color-foreground)]">
      <span className="h-4 w-0.5 rounded-full bg-[var(--color-primary)]" />
      {children}
    </h2>
  );
}

export function DashboardClient({
  initialData,
  initialFleet,
}: {
  initialData?: DashboardData | null;
  initialFleet?: FleetWorkResult | null;
} = {}) {
  const { webOrigin } = useDeployment();
  const { data, loading, error, reload } = useApi<DashboardData>(
    () => apiGet('/api/dashboard', { toast: false }),
    [],
    { initialData },
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="mb-8"><h1 className="text-2xl font-bold text-[var(--color-foreground)]">控制台</h1><p className="mt-1 text-sm text-[var(--color-muted-foreground)]">多站点中文软件分发平台管理</p></div>
        <Work compact initialData={initialFleet} />
        <div className="grid gap-4 sm:grid-cols-4">{[1, 2, 3, 4].map((i) => (<Card key={i}><Skeleton variant="text" width="5rem" /><Skeleton variant="title" width="3rem" height="2rem" /></Card>))}</div>
      </div>
    );
  }

  if (error) {
    return (<div><h1 className="text-2xl font-bold text-[var(--color-foreground)]">控制台</h1><Card className="mt-4"><p className="text-[var(--color-danger)]">加载失败: {error}</p></Card></div>);
  }

  if (!data) return null;

  const { overview, site_health, todos, today, nodes, services } = data;
  const hasDetails = todos.feedback.length + todos.pending_pan + todos.outdated_pan + todos.sync_errors.length + todos.disabled_sites;
  const activeSites = site_health.filter((s) => s.status === 'ACTIVE').length;
  const draftSites = site_health.filter((s) => s.status === 'DRAFT').length;
  const healthyNodes = nodes.filter((n) => n.healthy === true).length;
  const unhealthyNodes = nodes.filter((n) => n.healthy === false).length;

  const siteColumns: Column<SiteHealth>[] = [
    { key: 'domain', header: '站点', render: (s) => (<><p className="font-medium text-[var(--color-foreground)]">{s.name_zh ?? s.domain}</p><p className="font-data text-xs text-[var(--color-muted-foreground)]">{s.domain}</p></>) },
    { key: 'project_name', header: '项目', render: (s) => <span className="text-[var(--color-foreground)]">{s.project_name ?? '—'}</span> },
    { key: 'release_count', header: 'Release', render: (s) => <Badge variant={s.has_releases ? 'success' : 'default'}>{s.has_releases ? String(s.release_count) : '无'}</Badge> },
    { key: 'sync', header: '同步', render: (s) => <div>
      <Badge dot variant={s.sync_ok ? 'success' : s.sync_label === '同步失败' ? 'danger' : 'default'}>{s.sync_label}</Badge>
      {s.last_sync_at && <p className="text-xs">最近尝试 {formatTime(s.last_sync_at)}</p>}
    </div> },
    { key: 'status', header: '状态', render: (s) => <Badge variant={s.status === 'ACTIVE' ? 'success' : s.status === 'DRAFT' ? 'warning' : 'danger'}>{s.status}</Badge> },
    {
      key: 'health',
      header: '健康巡检',
      render: (s) => {
        const issues = s.issues ?? [];
        if (issues.length === 0) {
          return s.status === 'DRAFT' ? (
            <span className="text-xs text-[var(--color-muted-foreground)]">未上线</span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-[var(--color-success)]">
              <CheckCircleIcon className="h-3.5 w-3.5" />正常
            </span>
          );
        }
        return (
          <div className="flex flex-wrap gap-1">
            {issues.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className="inline-flex items-center gap-0.5 rounded bg-[var(--color-warning-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-warning-soft-foreground)] no-underline hover:underline"
              >
                <AlertIcon className="h-3 w-3 shrink-0" />
                {item.label}
              </a>
            ))}
          </div>
        );
      },
    },
  ];

  const nodeColumns: Column<NodeStatus>[] = [
    { key: 'name', header: '节点', render: (n) => (<><p className="font-medium text-[var(--color-foreground)]">{n.name}</p><p className="font-data text-xs text-[var(--color-muted-foreground)]">{n.endpoint}</p></>) },
    { key: 'region', header: '区域', render: (n) => <span className="rounded bg-[var(--color-border)] px-1.5 py-0.5 font-data text-xs text-[var(--color-muted-foreground)]">{n.region}</span> },
    { key: 'health', header: '健康', render: (n) => <Badge dot variant={n.healthy === true ? 'success' : n.healthy === false ? 'danger' : 'default'}>{n.healthy === true ? '正常' : n.healthy === false ? '异常' : '已禁用'}</Badge> },
    { key: 'disk', header: '磁盘', render: (n) => n.disk_usage != null ? <ProgressBar value={n.disk_usage} max={1} /> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'bandwidth', header: '带宽', render: (n) => n.bandwidth_usage != null ? <span className="font-data text-xs text-[var(--color-foreground)]">{`${(n.bandwidth_usage * 100).toFixed(0)}%`}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'cache', header: '缓存命中', render: (n) => n.cache_hit_ratio != null ? <span className={`font-data text-xs font-medium ${n.cache_hit_ratio > 0.5 ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}>{`${(n.cache_hit_ratio * 100).toFixed(0)}%`}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'cpu', header: 'CPU', render: (n) => n.cpu_percent != null ? <span className={`font-data text-xs font-medium ${n.cpu_percent >= 80 ? 'text-[var(--color-danger)]' : n.cpu_percent >= 60 ? 'text-[var(--color-warning)]' : 'text-[var(--color-foreground)]'}`}>{`${n.cpu_percent.toFixed(0)}%`}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'memory', header: '内存', render: (n) => n.memory_bytes != null ? <span className="font-data text-xs text-[var(--color-foreground)]">{formatBytes(n.memory_bytes)}</span> : <span className="text-xs text-[var(--color-muted-foreground)]">—</span> },
    { key: 'connections', header: '连接', render: (n) => <span className="font-data text-[var(--color-foreground)]">{n.active_connections}</span> },
  ];

  return (
    <div className="animate-fade-in space-y-6">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--color-foreground)]">控制台</h1>
          <p className="mt-1 font-data text-sm text-[var(--color-muted-foreground)]">
            多站点中文软件分发平台管理 · {overview.projects} 项目 · {overview.sites} 站点
          </p>
        </div>
        <button
          onClick={() => void reload()}
          className="inline-flex items-center gap-1.5 rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 text-sm font-medium text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-border)]"
        >
          <RefreshIcon className="h-4 w-4" /> 刷新
        </button>
      </div>

      {data.demoSite && <DemoSiteCard name={data.demoSite.name} />}
      <Work compact initialData={initialFleet} />
      <div><SectionTitle>概览</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="项目总数" value={overview.projects} />
          <StatCard label="站点总数" value={overview.sites} sub={`活跃 ${activeSites} · 草稿 ${draftSites} · 禁用 ${overview.disabled_sites}`} />
          <StatCard label="Release 总数" value={overview.releases} />
          <StatCard label="待处理反馈" value={todos.feedback.length} sub="按未处理反馈记录统计" />
        </div>
      </div>

      <div><SectionTitle>今日统计</SectionTitle>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="直链下载请求" value={today.downloads.total} sub={`请求成功 ${today.downloads.completed} · ${formatBytes(today.downloads.total_bytes)}`} />
          <StatCard label="整文件传输成功" value={today.downloads.full_transfers} sub="单次请求完整发送，不含分段请求" />
          <StatCard label="外部渠道跳转" value={today.redirects} sub="GitHub 和网盘" />
          <StatCard label="免费直链领取" value={today.free_grants} sub="按签发票据去重" />
          <StatCard label="兑换码尝试" value={today.redeems.total} sub={`成功 ${today.redeems.success} · 失败 ${today.redeems.failed}`} />
          <StatCard label="广告展示" value={today.ads.impressions} sub={`可见 ${today.ads.viewable}`} />
          <StatCard label="广告点击" value={today.ads.clicks} sub={`CTR ${today.ads.ctr}%`} />
          <StatCard label="节点" value={nodes.length} sub={`健康 ${healthyNodes} · 异常 ${unhealthyNodes}`} />
        </div>
        {today.downloads.by_site.length > 0 && (
          <Card className="mt-4">
            <p className="mb-3 text-sm font-medium text-[var(--color-muted-foreground)]">今日直链下载请求 · 分站点 Top {today.downloads.by_site.length}</p>
            <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
              {today.downloads.by_site.map((s) => (
                <div key={s.site_id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm text-[var(--color-foreground)]">
                    {s.brand_name ?? s.name_zh ?? s.domain ?? `站点 #${s.site_id}`}
                  </span>
                  <span className="shrink-0 rounded bg-[var(--color-info-soft)] px-2 py-0.5 font-data text-xs font-medium text-[var(--color-primary)]">{s.n}</span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      {services.length > 0 && (
        <div><SectionTitle>服务进程占用 <span className="ml-2 font-data text-sm font-normal text-[var(--color-muted-foreground)]">各服务自身进程 · CPU 按核心数归一</span></SectionTitle>
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--color-border)]">
                  <tr className="font-data text-xs uppercase tracking-wider text-[var(--color-muted-foreground)]">
                    <th className="pb-2 pr-4 font-medium">服务</th>
                    <th className="pb-2 pr-4 font-medium">CPU</th>
                    <th className="pb-2 pr-4 font-medium">内存 (RSS)</th>
                    <th className="pb-2 pr-4 font-medium">事件循环延迟</th>
                    <th className="pb-2 pr-4 font-medium">运行时长</th>
                    <th className="pb-2 font-medium">上报</th>
                  </tr>
                </thead>
                <tbody>
                  {services.map((s) => (
                    <tr key={s.service} className="border-b border-[var(--color-border)] last:border-0">
                      <td className="py-2 pr-4">
                        <p className="font-medium text-[var(--color-foreground)]">
                          {s.service === 'web' ? '前台 Web' : s.service === 'admin' ? '后台 Admin' : s.service}
                        </p>
                        <p className="font-data text-xs text-[var(--color-muted-foreground)]">
                          {s.pid != null ? `pid ${s.pid}` : '—'}
                        </p>
                      </td>
                      <td className="py-2 pr-4">
                        {s.cpuPercent != null ? (
                          <span className={`font-data font-medium ${cpuClass(s.cpuPercent)}`}>{s.cpuPercent.toFixed(1)}%</span>
                        ) : (
                          <span className="text-xs text-[var(--color-muted-foreground)]">—</span>
                        )}
                      </td>
                      <td className="py-2 pr-4 font-data text-[var(--color-foreground)]">
                        {s.memoryBytes != null ? formatBytes(s.memoryBytes) : '—'}
                      </td>
                      <td className="py-2 pr-4 font-data text-[var(--color-foreground)]">
                        {s.eventLoopLagMs != null ? `${s.eventLoopLagMs.toFixed(1)} ms` : '—'}
                      </td>
                      <td className="py-2 pr-4 font-data text-xs text-[var(--color-muted-foreground)]">
                        {formatUptime(s.uptimeSeconds)}
                      </td>
                      <td className="py-2">
                        <Badge variant={reportedStale(s.reportedAt) ? 'warning' : 'success'}>
                          {formatTime(s.reportedAt)}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      <div><SectionTitle>搜索 / SEO <span className="ml-2 font-data text-sm font-normal text-[var(--color-muted-foreground)]">站内搜索已启用 · 索引数据请前往各搜索平台查看</span></SectionTitle>
        <Card>
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--color-primary)]"><SearchIcon className="h-4 w-4" /></span>
              <div className="flex-1">
                <p className="font-medium text-[var(--color-foreground)]">站内搜索</p>
                <p className="text-sm text-[var(--color-muted-foreground)]">
                  各站点已提供 <code className="font-data rounded bg-[var(--color-border)] px-1">/search</code> 入口，可检索版本、下载文件与常见问题；搜索结果按站点隔离。
                </p>
              </div>
              <Badge variant="success">已启用</Badge>
            </div>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 text-[var(--color-muted-foreground)]"><TrendingIcon className="h-4 w-4" /></span>
              <div className="flex-1">
                <p className="font-medium text-[var(--color-foreground)]">搜索点击与索引</p>
                <p className="text-sm text-[var(--color-muted-foreground)]">
                  搜索点击、曝光与索引状态请前往 Google Search Console、必应 Webmaster、百度搜索资源平台查看（spec §13.2 允许外部平台查看/导入）。
                </p>
              </div>
            </div>
            {activeSites > 0 && (
              <div className="border-t border-[var(--color-border)] pt-3">
                <p className="mb-2 text-xs font-medium text-[var(--color-muted-foreground)]">站点搜索入口</p>
                <div className="flex flex-wrap gap-2">
                  {site_health
                    .filter((s) => s.status === 'ACTIVE')
                    .map((s) => (
                      <a
                        key={s.id}
                        href={`${siteOrigin(s.domain, webOrigin)}/search`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-2.5 py-1 font-data text-xs text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
                      >
                        {siteOrigin(s.domain, webOrigin)}/search ↗
                      </a>
                    ))}
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>

      {hasDetails > 0 && (
        <div><SectionTitle>反馈与运行明细</SectionTitle>
          <div className="space-y-3">
            {todos.feedback.map(f => (
              <Card key={'feedback-' + f.id}>
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="min-w-0 break-words">
                    <p className="font-medium">下载反馈 · {f.reason} · 累计 {f.reports} 次</p>
                    <p>{f.domain} · {f.target} · {formatTime(f.updated_at)}</p>
                  </div>
                  <a href={'/operations?feedback='+f.id} className="underline">排查</a>
                  <button className="text-[var(--color-primary)]" onClick={async () => {
                    const note = prompt('处理备注（选填，最多 300 字）');
                    if (note === null) return;
                    try {
                      await apiPatch('/api/download-feedback/' + f.id, { reports: f.reports, note });
                    } catch {
                      /* api-client 已提示 */
                    }
                    await reload();
                  }}>标记已处理</button>
                </div>
              </Card>
            ))}
            {todos.pending_pan > 0 && (
              <Card>
                <a href="/pan?tab=pending" className="flex items-center gap-3 hover:text-[var(--color-primary)]">
                  <HardDriveIcon className="h-4 w-4 text-[var(--color-warning)]" />
                  <div className="flex-1">
                    <p className="font-medium">网盘待上传</p>
                    <p className="text-sm text-[var(--color-muted-foreground)]">还有 {todos.pending_pan} 个渠道待处理</p>
                  </div>
                  <span className="text-sm text-[var(--color-primary)]">去处理 →</span>
                </a>
              </Card>
            )}
            {todos.outdated_pan > 0 && (
              <Card>
                <a href="/pan?tab=updates" className="flex items-center gap-3 hover:text-[var(--color-primary)]">
                  <RefreshIcon className="h-4 w-4 text-[var(--color-warning)]" />
                  <div className="flex-1">
                    <p className="font-medium">网盘版本待更新</p>
                    <p className="text-sm text-[var(--color-muted-foreground)]">{todos.outdated_pan} 个渠道尚未确认最新公开版本，原有链接保持可用</p>
                  </div>
                  <span className="text-sm text-[var(--color-primary)]">核对版本 →</span>
                </a>
              </Card>
            )}
            {todos.sync_errors.map((err) => (
              <Card key={err.id}><div className="flex items-start gap-3"><span className="mt-0.5 text-[var(--color-danger)]"><AlertIcon className="h-4 w-4" /></span><div className="flex-1"><p className="font-medium text-[var(--color-foreground)]">GitHub 同步异常 — {err.name}</p><p className="text-sm text-[var(--color-muted-foreground)]">{err.github_owner}/{err.github_repo}{err.last_error && ` · ${err.last_error}`}</p><p className="mt-0.5 font-data text-xs text-[var(--color-muted-foreground)]">连续失败 {err.consecutive_failures} 次 · 最后同步 {formatTime(err.last_sync_at)}</p></div><Badge variant="danger">错误</Badge></div></Card>
            ))}
            {todos.disabled_sites > 0 && (
              <Card><div className="flex items-start gap-3"><span className="mt-0.5 text-[var(--color-muted-foreground)]"><BanIcon className="h-4 w-4" /></span><div className="flex-1"><p className="font-medium text-[var(--color-foreground)]">禁用站点</p><p className="text-sm text-[var(--color-muted-foreground)]">有 {todos.disabled_sites} 个站点处于 DISABLED 状态</p></div><Badge variant="warning">{todos.disabled_sites}</Badge></div></Card>
            )}
          </div>
        </div>
      )}

      <div><SectionTitle>站点健康 <span className="ml-2 font-data text-sm font-normal text-[var(--color-muted-foreground)]">({activeSites} 活跃)</span></SectionTitle>
        <Table columns={siteColumns} data={site_health} rowKey={(s) => String(s.id)} emptyText="暂无正式站点" />
      </div>

      {nodes.length > 0 && (
        <div><SectionTitle>下载节点</SectionTitle>
          <Table columns={nodeColumns} data={nodes} rowKey={(n) => String(n.id)} emptyText="暂无节点" />
        </div>
      )}
    </div>
  );
}
