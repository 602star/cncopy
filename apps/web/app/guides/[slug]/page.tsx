import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import SiteShell from '@/components/SiteShell';
import { ReleaseBody } from '@/components/ReleaseBody';
import { buildSiteMetadata } from '@/lib/metadata';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { buildArticleJsonLd, type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  const { slug } = await params;
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const article = content.articles.find((a) => a.slug === slug);
  if (!article) return buildSiteMetadata(site, { path: `/guides/${encodeURIComponent(slug)}` });
  return buildSiteMetadata(site, {
    title: article.title,
    description: article.description,
    keywords: article.keywords,
    path: `/guides/${encodeURIComponent(slug)}`,
  });
}

export default async function GuidePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const site = await requirePrimarySite();
  const { slug } = await params;
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const article = content.articles.find((a) => a.slug === slug);
  if (!article) notFound();

  const canonical = `https://${site.domain}`;
  const url = `${canonical}/guides/${encodeURIComponent(slug)}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '使用教程', url: `${canonical}/guides` },
    { name: article.title },
  ];

  return (
    <SiteShell
      site={site}
      breadcrumb={breadcrumb}
      path={`/guides/${encodeURIComponent(slug)}`}
      extraJsonLd={[buildArticleJsonLd(site, article, url)]}
    >
      <article>
        <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-foreground)]">
          {article.title}
        </h1>
        {article.publishedAt ? (
          <p className="font-data mt-3 text-xs text-[var(--color-muted-foreground)]">{article.publishedAt}</p>
        ) : null}
        {article.body ? (
          <div className="mt-6 border-l-2 border-[var(--color-accent)] bg-[var(--color-card-background)] p-6 sm:p-8">
            <ReleaseBody body={article.body} />
          </div>
        ) : null}
      </article>
    </SiteShell>
  );
}
