import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import ReleasesClient from '@/components/ReleasesClient';
import { buildSiteMetadata } from '@/lib/metadata';
import { listPublicReleases, listPublicReleasesPage } from '@/lib/releases';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 10;

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '更新日志', path: '/releases' });
}

export default async function ReleasesPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string }>;
}) {
  const site = await requirePrimarySite();
  const sp = await searchParams;
  const rawPage = Number(sp.page);
  const pageNum = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const query = (sp.q ?? '').trim();

  const [paged, allSummary] = await Promise.all([
    listPublicReleasesPage(site.projectId, { page: pageNum, pageSize: PAGE_SIZE, query }),
    listPublicReleases(site.projectId, 'summary'),
  ]);

  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '更新日志' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/releases">
      <PageHeader title="更新日志" />
      {allSummary.length === 0 ? (
        <p className="text-[var(--color-muted-foreground)]">暂无发布版本。</p>
      ) : (
        <ReleasesClient
          releases={paged.items.map((r) => ({
            id: r.id,
            tag: r.tag,
            issueNote: r.issueNote,
            name: r.name,
            publishedAt: r.publishedAt?.toISOString() ?? null,
            prerelease: r.prerelease,
          }))}
          total={paged.total}
          page={paged.page}
          pageSize={paged.pageSize}
          totalPages={paged.totalPages}
          initialQuery={query}
          tagOptions={allSummary.map((r) => ({ tag: r.tag, name: r.name }))}
        />
      )}
    </SiteShell>
  );
}
