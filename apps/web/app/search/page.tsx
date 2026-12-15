import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { directory } from '@/lib/directory';
import { loadSiteContent } from '@/lib/site-content';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import SearchClient from '@/components/SearchClient';
import { buildSiteMetadata } from '@/lib/metadata';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '搜索', path: '/search' });
}

export default async function SearchPage() {
  const site = await requirePrimarySite();
  const entries = directory(createDb(getPool()), site.domain, true);
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '搜索' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/search">
      <PageHeader title="搜索与软件总览" />
      <Suspense fallback={<p className="text-sm text-[var(--color-muted-foreground)]">加载中…</p>}>
        <SearchClient entries={entries} guides={content.articles.slice(0, 4).map(({ slug, title }) => ({ slug, title }))} />
      </Suspense>
    </SiteShell>
  );
}
