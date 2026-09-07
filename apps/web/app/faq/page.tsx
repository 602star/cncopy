import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import { buildSiteMetadata } from '@/lib/metadata';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { buildFaqPageJsonLd, type BreadcrumbItem } from '@/lib/structured-data';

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
    <SiteShell
      site={site}
      breadcrumb={breadcrumb}
      path="/faq"
      extraJsonLd={content.faq.length > 0 ? [buildFaqPageJsonLd(content.faq)] : undefined}
    >
      <PageHeader title="常见问题" />
      {content.faq.length === 0 ? (
        <p className="text-[var(--color-muted-foreground)]">暂无常见问题。</p>
      ) : (
        <div className="border-t border-[var(--color-border)]">
          {content.faq.map((item, i) => (
            <div key={item.q} className="group border-b border-[var(--color-border)] py-6">
              <div className="flex items-baseline gap-4">
                <span className="font-data shrink-0 text-sm font-bold text-[var(--color-accent)]">
                  Q{String(i + 1).padStart(2, '0')}
                </span>
                <h2 className="font-display text-lg font-semibold text-[var(--color-foreground)]">{item.q}</h2>
              </div>
              <p className="mt-3 pl-12 leading-relaxed text-[var(--color-muted-foreground)]">{item.a}</p>
            </div>
          ))}
        </div>
      )}
    </SiteShell>
  );
}