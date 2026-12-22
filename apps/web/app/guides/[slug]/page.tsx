import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { downloadEntries } from '@/lib/download-entry';
import RelatedSoftware from '@/components/RelatedSoftware';
import GuideDownloadLink from '@/components/GuideDownloadLink';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import SiteShell from '@/components/SiteShell';
import { ReleaseBody } from '@/components/ReleaseBody';
import { buildSiteMetadata } from '@/lib/metadata';
import { adaptiveGridCols } from '@/lib/grid-cols';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata, isPreviewRequest } from '@/lib/site-context';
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
    type: 'article',
    publishedTime: article.publishedAt || undefined,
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

  const entry = downloadEntries(createDb(getPool()), [site.id]).get(site.id);
  const canonical = `https://${site.domain}`;
  const url = `${canonical}/guides/${encodeURIComponent(slug)}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: '使用教程', url: `${canonical}/guides` },
    { name: article.title },
  ];
  // 相关教程：同站其他文章（排除当前），最多推荐 3 篇。
  const related = content.articles.filter((a) => a.slug !== slug).slice(0, 3);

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
            <ReleaseBody body={article.body} guide />
          </div>
        ) : null}
      </article>

      {/* SEO 长尾文章 → 下载的转化闭环：文章读完后引导到下载页，?ref 用于归因统计。 */}
      <section className="mt-12 border-2 border-[var(--color-foreground)] bg-[var(--color-card-background)] p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-foreground)]">
              {entry ? '准备好开始使用了吗？' : '安装包待发布'}
            </h2>
            <p className="mt-1.5 text-sm text-[var(--color-muted-foreground)]">
              {entry ? '前往下载页面查看可用渠道。' : '可以先了解版本变化。'}
            </p>
          </div>
          <GuideDownloadLink slug={slug} enabled={!(await isPreviewRequest())} available={!!entry} />
        </div>
      </section>

      {related.length > 0 ? (
        <section className="mt-12 border-t-2 border-[var(--color-foreground)] pt-8">
          <h2 className="font-display mb-5 text-xl font-bold text-[var(--color-foreground)]">相关教程</h2>
          <div className={`grid gap-4 ${adaptiveGridCols(related.length, 3)}`}>
            {related.map((a) => (
              <Link
                key={a.slug}
                href={`/guides/${encodeURIComponent(a.slug)}`}
                className="group flex flex-col gap-1.5 border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 no-underline transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)]"
              >
                <span className="font-display text-base font-semibold text-[var(--color-foreground)] group-hover:text-[var(--color-primary)]">
                  {a.title}
                </span>
                {a.description ? (
                  <span className="text-xs leading-relaxed text-[var(--color-muted-foreground)]">{a.description}</span>
                ) : null}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      <RelatedSoftware domain={site.domain}/>
    </SiteShell>
  );
}
