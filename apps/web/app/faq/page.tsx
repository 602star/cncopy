import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import { buildSiteMetadata } from '@/lib/metadata';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { Card } from '@cncopy/ui';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '常见问题', path: '/faq' });
}

export default async function FaqPage() {
  const site = await requirePrimarySite();
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '常见问题' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/faq">
      <PageHeader title="常见问题" />
      {content.faq.length === 0 ? (
        <p className="text-[var(--color-muted-foreground)]">暂无常见问题。</p>
      ) : (
        <div className="space-y-3">
          {content.faq.map((item) => (
            <Card key={item.q}>
              <h2 className="text-base font-semibold text-[var(--color-foreground)]">{item.q}</h2>
              <p className="mt-2 leading-relaxed text-[var(--color-muted-foreground)]">{item.a}</p>
            </Card>
          ))}
        </div>
      )}
    </SiteShell>
  );
}