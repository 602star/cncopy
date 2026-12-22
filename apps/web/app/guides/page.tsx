import type { Metadata } from 'next';
import Link from 'next/link';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import { buildSiteMetadata } from '@/lib/metadata';
import { adaptiveGridCols } from '@/lib/grid-cols';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '使用教程', path: '/guides' });
}

export default async function GuidesPage() {
  const site = await requirePrimarySite();
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '使用教程' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/guides">
      <PageHeader title="使用教程" />
      {content.articles.length === 0 ? (
        <p className="text-[var(--color-muted-foreground)]">暂无教程。</p>
      ) : (
        <div className={`grid gap-4 ${adaptiveGridCols(content.articles.length, 2)}`}>
          {content.articles.map((a) => (
            <Link
              key={a.slug}
              href={`/guides/${encodeURIComponent(a.slug)}`}
              className="group border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 no-underline transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)]"
            >
              <h2 className="font-display text-lg font-semibold text-[var(--color-foreground)] group-hover:text-[var(--color-primary)]">
                {a.title}
              </h2>
              {a.description ? (
                <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted-foreground)]">{a.description}</p>
              ) : null}
              {a.publishedAt ? (
                <span className="font-data mt-3 block text-xs text-[var(--color-muted-foreground)]">{a.publishedAt}</span>
              ) : null}
            </Link>
          ))}
        </div>
      )}
    </SiteShell>
  );
}
