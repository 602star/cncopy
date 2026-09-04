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
        <ol className="border-t border-[var(--color-border)]">
          {content.install.steps.map((step, i) => (
            <li key={step.title} className="flex gap-5 border-b border-[var(--color-border)] py-6">
              <span className="font-data mt-1 flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[var(--color-foreground)] text-sm font-bold text-[var(--color-foreground)]">
                {i + 1}
              </span>
              <div>
                <h2 className="font-display text-lg font-semibold text-[var(--color-foreground)]">{step.title}</h2>
                {step.body ? (
                  <p className="mt-2 leading-relaxed text-[var(--color-muted-foreground)]">{step.body}</p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </SiteShell>
  );
}