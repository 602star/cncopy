'use client';
import { useDeployment } from '@/components/DeploymentContext';
import { siteOrigin } from '@/lib/deployment';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, Table, Pagination, showToast, type Column } from '@cncopy/ui';
import { apiGet, apiPost, apiPut, useApi } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';

import { ProjectLabels, useProjectTable } from '../_components/ProjectClassification';
import { SearchInput } from '../_components/SearchInput';
import type { ProjectSummary } from '@/lib/project-classification';

interface SeoSiteRow {
  project: ProjectSummary;
  id: number;
  domain: string;
  name_zh: string | null;
  project_id: number;
  status: string;
}

interface SeoLogRow {
  id: number;
  level: string;
  message: string;
  context: Record<string, unknown> | null;
  created_at: string | null;
}

interface SeoSubmitOverview {
  indexNowConfigured: boolean;
  indexNowKey?: string | null;
  sites: SeoSiteRow[];
  logs: SeoLogRow[];
}

function randomHexKey(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export default function SeoPanelPage() {
  const { webOrigin } = useDeployment();
  const { data, loading, error, reload } = useApi<SeoSubmitOverview>(
    () => apiGet('/api/seo-submit', { toast: false }),
    [],
  );
  const [pushingId, setPushingId] = useState<number | 'all' | null>(null);
  const [generatingKey, setGeneratingKey] = useState(false);

  async function generateAndSaveKey() {
    setGeneratingKey(true);
    try {
      const key = randomHexKey(16);
      await apiPut('/api/settings', { settings: { 'seo.indexnow_key': key } });
      showToast('已生成并启用 IndexNow Key，前台将自动响应校验文件', 'success');
      await reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理
    } finally {
      setGeneratingKey(false);
    }
  }

  const table = useProjectTable<SeoSiteRow>({
    data: data?.sites ?? [], pageSize: 15, searchText: (s) => `${s.name_zh ?? ''} ${s.domain}`,
  }, (s) => s.project);

  async function triggerPush(siteId?: number) {
    setPushingId(siteId ?? 'all');
    try {
      const res = await apiPost<{ sites: number; submitted: number; errored: number }>(
        '/api/seo-submit',
        siteId ? { siteId } : {},
      );
      if (res.errored > 0) {
        showToast(`推送完成：${res.sites} 站共 ${res.submitted} 条成功，${res.errored} 站失败`, 'error');
      } else {
        showToast(`推送成功：${res.sites} 站共提交 ${res.submitted} 条 URL`, 'success');
      }
      void reload();
    } catch {
      // 错误 toast 已由 api-client 统一处理
    } finally {
      setPushingId(null);
    }
  }

  const siteColumns: Column<SeoSiteRow>[] = [
    {
      key: 'domain',
      header: '站点',
      render: (s) => (
        <div>
          <p className="font-medium text-[var(--color-foreground)]">{s.name_zh ?? s.domain}</p>
          <p className="font-data text-xs text-[var(--color-muted-foreground)]">{s.domain}</p>
          <ProjectLabels project={s.project} />
        </div>
      ),
    },
    {
      key: 'endpoints',
      header: 'SEO 入口',
      render: (s) => (
        <div className="flex flex-wrap gap-2 text-xs">
          <a href={`${siteOrigin(s.domain, webOrigin)}/sitemap.xml`} target="_blank" rel="noreferrer" className="text-[var(--color-primary)] hover:underline">sitemap.xml</a>
          <a href={`${siteOrigin(s.domain, webOrigin)}/robots.txt`} target="_blank" rel="noreferrer" className="text-[var(--color-primary)] hover:underline">robots.txt</a>
          <a href={`${siteOrigin(s.domain, webOrigin)}/llms.txt`} target="_blank" rel="noreferrer" className="text-[var(--color-primary)] hover:underline">llms.txt</a>
        </div>
      ),
    },
    {
      key: 'action',
      header: '操作',
      render: (s) => (
        <Button
          size="sm"
          variant="secondary"
          disabled={!data?.indexNowConfigured}
          loading={pushingId === s.id}
          onClick={() => void triggerPush(s.id)}
        >
          补推 IndexNow
        </Button>
      ),
    },
  ];

  const logColumns: Column<SeoLogRow>[] = [
    {
      key: 'created_at',
      header: '时间',
      render: (l) => (
        <span className="font-data text-xs text-[var(--color-muted-foreground)]">
          {l.created_at ? new Date(l.created_at).toLocaleString('zh-CN') : '—'}
        </span>
      ),
    },
    {
      key: 'level',
      header: '级别',
      render: (l) => (
        <Badge variant={l.level === 'error' ? 'danger' : l.level === 'warn' ? 'warning' : 'success'}>
          {l.level}
        </Badge>
      ),
    },
    {
      key: 'message',
      header: '摘要',
      render: (l) => <span className="text-sm text-[var(--color-foreground)]">{l.message}</span>,
    },
  ];

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader
        title="SEO 索引推送"
        description="管理 IndexNow 主动推送状态、一键手动补推与最近推送历史"
        actions={
          <Button
            disabled={!data?.indexNowConfigured}
            loading={pushingId === 'all'}
            onClick={() => void triggerPush()}
          >
            全站一键补推
          </Button>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium text-[var(--color-foreground)]">IndexNow 推送通道</p>
                <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                  {data?.indexNowConfigured
                    ? `已启用：GitHub Release 同步更新时自动推送，前台所有站点自动响应 /${data.indexNowKey ?? '<KEY>'}.txt 校验文件（免配 Nginx）。`
                    : '尚未配置 IndexNow Key。点击右侧「一键生成并启用」即可立即开启，无需修改环境变量或重启服务。'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={data?.indexNowConfigured ? 'outline' : 'primary'}
                  loading={generatingKey}
                  onClick={() => void generateAndSaveKey()}
                >
                  {data?.indexNowConfigured ? '重新生成 Key' : '一键生成并启用'}
                </Button>
                <Link
                  href="/settings#integrations-settings"
                  className="inline-flex items-center rounded-[var(--radius)] border border-[var(--color-border)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]"
                >
                  在设置中修改
                </Link>
                <Badge variant={data?.indexNowConfigured ? 'success' : 'warning'}>
                  {data?.indexNowConfigured ? '已启用' : '未配置'}
                </Badge>
              </div>
            </div>
          </Card>

          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">活跃站点（{data?.sites.length ?? 0}）</h2>
              <SearchInput value={table.query} onChange={table.setQuery} placeholder="搜索站点、域名或项目" />
            </div>
            {table.filters}
            <Table columns={siteColumns} data={table.rows} loading={loading} rowKey={(s) => String(s.id)} />
            <Pagination current={table.page} total={table.total} pageSize={table.pageSize} onChange={table.setPage} className="mt-4" />
          </Card>

          <Card>
            <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">
              最近推送历史（最新 30 条）
            </h2>
            <Table columns={logColumns} data={data?.logs ?? []} loading={loading} rowKey={(l) => String(l.id)} />
          </Card>
        </>
      )}
    </div>
  );
}
