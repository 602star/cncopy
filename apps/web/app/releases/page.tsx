import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import ReleasesClient from '@/components/ReleasesClient';
import { buildSiteMetadata } from '@/lib/metadata';
import { listPublicReleases } from '@/lib/releases';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '更新日志', path: '/releases' });
}

export default async function ReleasesPage() {
  const site = await requirePrimarySite();
  const releases = await listPublicReleases(site.projectId, 'changelog');
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '更新日志' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/releases">
      <PageHeader title="更新日志" />
      {releases.length === 0 ? (
        <p className="text-[var(--color-muted-foreground)]">暂无发布版本。</p>
      ) : (
        <ReleasesClient
          releases={releases.map((r) => ({
            id: r.id,
            tag: r.tag,issueNote:r.issueNote,
            name: r.name,
            body: r.body ?? null,
            publishedAt: r.publishedAt?.toISOString() ?? null,
            prerelease: r.prerelease,
          }))}
        />
      )}
    </SiteShell>
  );
}