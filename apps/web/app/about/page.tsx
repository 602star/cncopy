import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import StandardPageBody from '@/components/StandardPageBody';
import { buildSiteMetadata } from '@/lib/metadata';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '关于', path: '/about' });
}

export default async function AboutPage() {
  const site = await requirePrimarySite();
  const content = (await loadSiteContent({ id: site.id, slug: site.slug })).about;
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: content.title || '关于' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/about">
      <PageHeader title={content.title || '关于本站'} />
      {content.intro ? (
        <p className="mb-4 text-[var(--color-muted-foreground)]">{content.intro}</p>
      ) : null}
      <StandardPageBody body={content.body} />
    </SiteShell>
  );
}
