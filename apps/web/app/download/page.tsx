import type { Metadata } from 'next';
import Link from 'next/link';
import DownloadClient from '@/components/DownloadClient';
import type { AssetRow } from '@/components/AssetList';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import AdSlot from '@/components/AdSlot';
import { PinIcon } from '@/components/icons';
import { buildSiteMetadata } from '@/lib/metadata';
import { getDistributionsForAssets, getPanDistributionsForProject } from '@/lib/distributions';
import { listPublicAssetsByProject, listPublicReleases } from '@/lib/releases';
import { formatDate } from '@/lib/format';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';
import { AdSlotKey, DistributionStatus, PAN_PROVIDER_LABELS } from '@cncopy/shared';
import { headers } from 'next/headers';
import { resolveDownloadOrigin } from '@/lib/download-origin';
import { getPublicFreeDirectConfig } from '@/lib/free-direct';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '下载', path: '/download' });
}

export default async function DownloadPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const rawRef = (await searchParams).ref;
  const sourceRef = typeof rawRef === 'string' && /^[a-z0-9][a-z0-9-]{0,127}$/.test(rawRef) ? rawRef : undefined;
  const site = await requirePrimarySite();
  const host = (await headers()).get('host');
  const downloadOrigin = resolveDownloadOrigin(site, host);
  const freeDirect = getPublicFreeDirectConfig();
  const [content, releases, rows, rawPanDists] = await Promise.all([
    loadSiteContent({ id: site.id, slug: site.slug }),
    listPublicReleases(site.projectId),
    listPublicAssetsByProject(site.projectId),
    getPanDistributionsForProject(site.projectId),
  ]);

  const distMap = await getDistributionsForAssets(rows.map((r) => r.assetId));
  const assetsByTag: Record<string, AssetRow[]> = {};
  for (const r of rows) {
    const list = assetsByTag[r.tag] ?? (assetsByTag[r.tag] = []);
    list.push({
      id: r.assetId,
      name: r.name,
      size: r.size,
      content_type: r.content_type,
      digest: r.digest,
      distributions: distMap.get(r.assetId) ?? [],
    });
  }

  const latest = releases[0];
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '下载' },
  ];

  // 项目级网盘渠道(就绪/需授权才展示),固定陈列,与版本选择无关。
  const panDists = rawPanDists.filter(
    (d) => d.status === DistributionStatus.READY || d.status === DistributionStatus.AUTH_REQUIRED,
  );

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/download">
      <PageHeader title="下载" />
      {content.download.intro ? (
        <p className="mb-4 text-[var(--color-muted-foreground)]">{content.download.intro}</p>
      ) : null}

      <AdSlot siteId={site.id} slotKey={AdSlotKey.DOWNLOAD_TOP} path="/download" />

      {content.download.notes.length > 0 ? (
        <ul className="mb-8 space-y-2 border-l-2 border-[var(--color-accent)] bg-[var(--color-card-background)] p-5 text-sm text-[var(--color-muted-foreground)]">
          {content.download.notes.map((note) => (
            <li key={note} className="flex items-start gap-2.5">
              <PinIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {/* 网盘下载(项目级渠道,固定陈列) */}
      <section id="pan-downloads" className="mt-8 scroll-mt-20">
        <h2 className="font-display mb-4 text-xl font-bold text-[var(--color-foreground)]">网盘下载</h2>
        {panDists.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {panDists.map((d) => (
              <a
                key={d.id}
                href={`/go/pan/${d.id}${sourceRef ? `?ref=${encodeURIComponent(sourceRef)}` : ''}`}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center whitespace-nowrap border border-[var(--color-border)] bg-[var(--color-card-background)] px-4 py-2 text-sm font-medium text-[var(--color-foreground)] no-underline transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)]"
              >
                {PAN_PROVIDER_LABELS[d.provider] ?? '网盘'}
                {d.accessCode ? ` · 提取码 ${d.accessCode}` : ''}
              </a>
            ))}
          </div>
        ) : (
          <p className="text-[var(--color-muted-foreground)]">网盘下载：暂未提供</p>
        )}
      </section>

      {/* 下载渠道后(引流) */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.DOWNLOAD_AFTER_CHANNELS} path="/download" />

      <section className="mt-10">
        <h2 className="font-display mb-5 text-xl font-bold text-[var(--color-foreground)]">
          {latest ? `最新版本 ${latest.tag}` : '下载文件'}
        </h2>
        {releases.length > 0 ? (
          <DownloadClient
            sourceRef={sourceRef}
            releases={releases.map((r) => ({
              tag: r.tag,
              name: r.name,
              prerelease: r.prerelease,
              publishedAt: formatDate(r.publishedAt) || null,
            }))}
            assetsByTag={assetsByTag}
            githubVisibility={site.githubVisibility}
            downloadOrigin={downloadOrigin}
            purchaseUrl={content.download.purchaseUrl}
            freeDirect={freeDirect}
          />
        ) : (
          <p className="text-[var(--color-muted-foreground)]">
            暂无发布版本，<Link href="/releases" className="text-[var(--color-primary)] hover:underline">查看更新日志</Link>。
          </p>
        )}
      </section>
    </SiteShell>
  );
}