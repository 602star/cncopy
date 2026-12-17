import { redeemContact } from '@cncopy/shared/redirect';
import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import StandardPageBody from '@/components/StandardPageBody';
import { buildSiteMetadata } from '@/lib/metadata';
import Link from 'next/link';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '联系我们', path: '/contact' });
}

export default async function ContactPage() {
  const site = await requirePrimarySite();
  const content = (await loadSiteContent({ id: site.id, slug: site.slug })).contact;
  const { email } = redeemContact(undefined, content.email);
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: content.title || '联系我们' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/contact">
      <PageHeader title={content.title || '联系我们'} />
      {content.intro ? (
        <p className="mb-4 text-[var(--color-muted-foreground)]">{content.intro}</p>
      ) : null}
      {email ? (
        <p className="mb-4 text-[var(--color-foreground)]">
          邮箱:{' '}
          <a href={`mailto:${email}`} className="text-[var(--color-primary)] hover:underline">
            {email}
          </a>
        </p>
      ) : null}
      <StandardPageBody body={content.note} />
      <Link className="mt-4 inline-block underline" href="/download">
        返回下载页，选择文件或提交反馈 →
      </Link>
    </SiteShell>
  );
}
