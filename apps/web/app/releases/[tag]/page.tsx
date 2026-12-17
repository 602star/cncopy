import { redeemContact } from '@cncopy/shared/redirect';
import { downloadRules } from '@/lib/site-rules';
import { FollowLink } from '@/components/MemberPanel';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import AssetList from '@/components/AssetList';
import SiteShell from '@/components/SiteShell';
import AdSlot from '@/components/AdSlot';
import { ReleaseBody } from '@/components/ReleaseBody';
import { formatDate } from '@/lib/format';
import Link from 'next/link';
import { availableFiles } from '@/lib/releases';
import { buildSiteMetadata } from '@/lib/metadata';
import { brandOf } from '@/lib/seo-config';
import { getPublicReleaseByTag } from '@/lib/releases';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { Badge } from '@cncopy/ui';
import { AdSlotKey } from '@cncopy/shared';
import { type BreadcrumbItem } from '@/lib/structured-data';
import { headers } from 'next/headers';
import { resolveDownloadOrigin } from '@/lib/download-origin';
import { getPublicFreeDirectConfig } from '@/lib/free-direct';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tag: string }>;
}): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  const { tag } = await params;
  const detail = await getPublicReleaseByTag(site.projectId, tag);
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const brand = brandOf(site);
  const name = detail?.release.name ?? tag;
  const summaryZh = content.releaseSummaries.find((s) => s.tag === tag)?.summary;
  return buildSiteMetadata(site, {
    title: `${name} 更新日志 - ${brand}官方下载`,
    description: summaryZh || `${brand} ${tag} 版本更新说明、新功能与下载地址。`,
    path: `/releases/${encodeURIComponent(tag)}`,
  });
}

export default async function ReleaseDetailPage({ params }: { params: Promise<{ tag: string }> }) {
  const site = await requirePrimarySite();
  const rules = downloadRules(site.id);
  const requestHeaders = await headers();
  const downloadOrigin = resolveDownloadOrigin(
    site,
    requestHeaders.get('host'),
    requestHeaders.get('x-forwarded-proto'),
  );
  const freeDirect = getPublicFreeDirectConfig();
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const { tag } = await params;
  const detail = await getPublicReleaseByTag(site.projectId, tag);

  if (!detail) {
    notFound();
  }

  const { release } = detail;
  const summaryZh = content.releaseSummaries.find((s) => s.tag === tag)?.summary;
  const assetsWithChannels = await availableFiles(site.projectId, release.id, {
    direct: rules.direct,
    github: rules.github && site.githubVisibility !== 'DISABLED',
  });
  const { purchaseUrl, email } = redeemContact(content.download.purchaseUrl, content.contact.email);
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '更新日志', url: `${canonical}/releases` },
    { name: release.name ?? release.tag },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path={`/releases/${encodeURIComponent(tag)}`}>
      <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-foreground)]">
        {release.name ?? release.tag}
      </h1>
      {release.issue_note && (
        <p role="status" className="my-4 border-l-4 border-amber-500 p-4">
          建议暂缓升级。{release.issue_note}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2.5 text-sm text-[var(--color-muted-foreground)]">
        <code className="font-data border border-[var(--color-border)] bg-[var(--color-background)] px-2 py-0.5 text-xs">
          {release.tag}
        </code>
        {release.published_at ? (
          <span className="font-data text-xs">{formatDate(release.published_at)}</span>
        ) : null}
        {release.prerelease ? <Badge variant="warning">预发布</Badge> : null}
      </div>

      <FollowLink />
      {summaryZh ? (
        <p className="mt-5 max-w-3xl border-l-2 border-[var(--color-primary)] pl-4 text-base leading-relaxed text-[var(--color-foreground)]">
          {summaryZh}
        </p>
      ) : null}

      {release.body ? (
        <section className="my-8 border-l-2 border-[var(--color-accent)] bg-[var(--color-card-background)] p-6 sm:p-8">
          <h2 className="font-display mb-4 text-xl font-bold text-[var(--color-foreground)]">
            更新说明
          </h2>
          <ReleaseBody body={release.body} />
        </section>
      ) : null}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_260px] lg:items-start lg:gap-8">
        <div className="min-w-0">
          <AdSlot
            siteId={site.id}
            slotKey={AdSlotKey.RELEASE_AFTER_INFO}
            path={`/releases/${encodeURIComponent(tag)}`}
          />

          <section className="mt-8">
            <h2 className="font-display mb-5 text-xl font-bold text-[var(--color-foreground)]">
              下载文件
            </h2>
            {assetsWithChannels.length ? (
              <AssetList
                support={{
                  tag,
                  email,
                  siteKey: freeDirect.turnstileEnabled ? freeDirect.turnstileSiteKey : undefined,
                }}
                assets={assetsWithChannels}
                directEnabled={rules.direct}
                githubVisibility={rules.github ? site.githubVisibility : 'DISABLED'}
                downloadOrigin={downloadOrigin}
                purchaseUrl={purchaseUrl}
                freeDirect={freeDirect}
              />
            ) : (
              <p>
                该版本暂无可用安装包。
                <Link className="underline" href="/download">
                  查看其他渠道或反馈 →
                </Link>
              </p>
            )}
          </section>
        </div>

        {/* 侧栏广告(仅桌面) */}
        <aside className="hidden lg:block">
          <AdSlot
            siteId={site.id}
            slotKey={AdSlotKey.RELEASE_SIDEBAR}
            path={`/releases/${encodeURIComponent(tag)}`}
          />
        </aside>
      </div>
    </SiteShell>
  );
}
