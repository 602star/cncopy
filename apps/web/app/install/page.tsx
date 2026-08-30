import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import { buildSiteMetadata } from '@/lib/metadata';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '安装', path: '/install' });
}

export default async function InstallPage() {
  const site = await requirePrimarySite();
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '安装' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/install">
      <PageHeader title="安装" />
      {content.install.intro ? (
        <p className="mb-4 text-[var(--color-muted-foreground)]">{content.install.intro}</p>
      ) : null}

      {content.install.steps.length > 0 ? (
        <ol className="space-y-4">
          {content.install.steps.map((step, i) => (
            <li
              key={step.title}
              className="flex gap-4 rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-4"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] text-sm font-bold text-[var(--color-primary-foreground)]">
                {i + 1}
              </span>
              <div>
                <strong className="text-[var(--color-foreground)]">{step.title}</strong>
                {step.body ? (
                  <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">{step.body}</p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </SiteShell>
  );
}