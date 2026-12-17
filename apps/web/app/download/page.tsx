import { redeemContact } from '@cncopy/shared/redirect';
import { downloadRules } from '@/lib/site-rules';
import RelatedSoftware from '@/components/RelatedSoftware';
import { FollowLink } from '@/components/MemberPanel';
import type { Metadata } from 'next';
import Link from 'next/link';
import DownloadFeedback from '@/components/DownloadFeedback';
import DownloadClient from '@/components/DownloadClient';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import AdSlot from '@/components/AdSlot';
import { PinIcon } from '@/components/icons';
import { buildSiteMetadata } from '@/lib/metadata';
import { getPanDistributionsForProject } from '@/lib/distributions';
import { matchingStableTag, chooseDownload, listPublicReleases } from '@/lib/releases';
import { formatDate } from '@/lib/format';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';
import { AdSlotKey, PAN_PROVIDER_LABELS } from '@cncopy/shared';
import { headers } from 'next/headers';
import { resolveDownloadOrigin } from '@/lib/download-origin';
import { getPublicFreeDirectConfig } from '@/lib/free-direct';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '下载', path: '/download' });
}

export default async function DownloadPage({
  searchParams,
}: {
  searchParams: Promise<{
    ref?: string;
    tag?: string;
    platform?: string;
    arch?: string;
    pan?: string;
  }>;
}) {
  const { ref: rawRef, tag, platform, arch, pan } = await searchParams;
  const sourceRef =
    typeof rawRef === 'string' && /^[a-z0-9][a-z0-9-]{0,127}$/.test(rawRef) ? rawRef : undefined;
  const site = await requirePrimarySite();
  const requestHeaders = await headers();
  const downloadOrigin = resolveDownloadOrigin(
    site,
    requestHeaders.get('host'),
    requestHeaders.get('x-forwarded-proto'),
  );
  const freeDirect = getPublicFreeDirectConfig();
  const siteKey = freeDirect.turnstileEnabled ? freeDirect.turnstileSiteKey : undefined;
  const rules = downloadRules(site.id);
  const [content, releases, panDists] = await Promise.all([
    loadSiteContent({ id: site.id, slug: site.slug }),
    listPublicReleases(site.projectId),
    rules.pan ? getPanDistributionsForProject(site.projectId) : [],
  ]);

  const preferred = releases.find((r) => !r.prerelease) ?? releases[0];
  const github = rules.github && site.githubVisibility !== 'DISABLED';
  const { selected, files, missing, requested, alternative, unavailable } = await chooseDownload(
    site.projectId,
    releases,
    tag,
    { direct: rules.direct, github },
  );
  const replacementTag = unavailable
    ? matchingStableTag(site.projectId, { direct: rules.direct, github })
    : null;
  function versionUrl(next: string) {
    const params = new URLSearchParams({ tag: next });
    if (typeof platform === 'string') params.set('platform', platform);
    if (typeof arch === 'string') params.set('arch', arch);
    if (sourceRef) params.set('ref', sourceRef);
    return '/download?' + params.toString();
  }
  const versionLabel =
    selected !== preferred ? '当前版本' : selected?.prerelease ? '最新预发布版' : '最新稳定版';
  const assets = files;

  const { purchaseUrl, email } = redeemContact(content.download.purchaseUrl, content.contact.email);
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [{ name: '首页', url: canonical }, { name: '下载' }];

  const replacement = panDists.find((d) => String(d.id) === pan);

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/download">
      <PageHeader title="下载" />
      <FollowLink />
      {unavailable && (
        <aside
          role="status"
          className="my-4 break-words border-l-4 border-amber-500 bg-amber-500/10 p-4"
        >
          <p>原链接的版本 {tag} 已不可用，请重新选择版本。</p>
          {replacementTag && (
            <Link className="mr-4 underline" href={versionUrl(replacementTag)}>
              查看稳定版 {replacementTag}
            </Link>
          )}
          <Link className="underline" href="/releases">
            查看版本列表
          </Link>
        </aside>
      )}
      {requested && (requested.issueNote || alternative || selected !== requested) && (
        <aside role="status" className="my-4 border-l-4 border-amber-500 bg-amber-500/10 p-4">
          {requested.issueNote && (
            <p>
              {requested.tag} 建议暂缓升级。{requested.issueNote}
            </p>
          )}
          {missing && (
            <p>
              {requested.tag} 暂无可用安装包。
              {selected !== requested && (
                <>
                  已切换至稳定版 {selected?.tag}。
                  <Link className="underline" href={versionUrl(requested.tag)}>
                    查看原版本
                  </Link>
                </>
              )}
            </p>
          )}
          {alternative && selected !== alternative && (
            <Link className="underline" href={versionUrl(alternative.tag)}>
              下载稳定版 {alternative.tag}
            </Link>
          )}
        </aside>
      )}
      {assets.length && content.download.intro ? (
        <p className="mb-4 hidden text-[var(--color-muted-foreground)] sm:block">
          {content.download.intro}
        </p>
      ) : null}

      <AdSlot siteId={site.id} slotKey={AdSlotKey.DOWNLOAD_TOP} path="/download" />

      {assets.length && (content.download.notes.length > 0 || content.download.intro) ? (
        <details className={content.download.notes.length ? 'mb-3' : 'mb-3 sm:hidden'}>
          <summary className="cursor-pointer text-sm underline">下载说明与注意事项</summary>
          {content.download.intro && (
            <p className="mt-2 text-sm sm:hidden">{content.download.intro}</p>
          )}
          <ul className="empty:hidden mt-2 space-y-2 border-l-2 border-[var(--color-accent)] bg-[var(--color-card-background)] p-5 text-sm text-[var(--color-muted-foreground)]">
            {content.download.notes.map((note) => (
              <li key={note} className="flex items-start gap-2.5">
                <PinIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {!unavailable && (
        <section className="mt-4">
          <h2 className="font-display mb-5 break-words text-xl font-bold text-[var(--color-foreground)]">
            {selected ? `${versionLabel} ${selected.tag}` : '下载文件'}
          </h2>
          {selected && assets.length ? (
            <DownloadClient
              support={{ tag: selected.tag, email, siteKey }}
              hasPan={panDists.length > 0}
              sourceRef={sourceRef}
              releases={releases.map((r) => ({
                tag: r.tag,
                name: r.name,
                prerelease: r.prerelease,
                publishedAt: formatDate(r.publishedAt) || null,
              }))}
              key={JSON.stringify([selected.tag, platform, arch])}
              tag={selected.tag}
              assets={assets}
              initialPlatform={platform}
              initialArch={arch}
              directEnabled={rules.direct}
              githubVisibility={rules.github ? site.githubVisibility : 'DISABLED'}
              downloadOrigin={downloadOrigin}
              purchaseUrl={purchaseUrl}
              freeDirect={freeDirect}
            />
          ) : panDists.length ? (
            <a href="#pan-downloads" className="underline">
              查看网盘下载 ↓
            </a>
          ) : (
            <div className="space-y-2">
              {!alternative && !requested?.issueNote && (
                <p role="status">{selected ? '该版本暂无可用安装包。' : '安装包待发布。'}</p>
              )}
              {selected && !alternative && (
                <Link href={'/releases/' + encodeURIComponent(selected.tag)} className="underline">
                  查看更新说明 →
                </Link>
              )}
              {!selected && (
                <Link href="/guides" className="underline">
                  查看使用教程 →
                </Link>
              )}
            </div>
          )}
          <DownloadFeedback
            key={selected?.id}
            tag={selected?.tag}
            assets={assets.map(({ id, name }) => ({ id, name }))}
            siteKey={siteKey}
          />
        </section>
      )}
      {/* 网盘下载(项目级渠道,固定陈列) */}
      {!unavailable && panDists.length > 0 && (
        <section id="pan-downloads" className="mt-8 scroll-mt-20">
          <h2 className="font-display mb-4 text-xl font-bold text-[var(--color-foreground)]">
            网盘下载
          </h2>
          {replacement && (
            <p role="status" className="mb-3 text-sm">
              原网盘链接已失效，请改用{PAN_PROVIDER_LABELS[replacement.provider]}。
              {replacement.accessCode
                ? `提取码 ${replacement.accessCode}`
                : replacement.status === 'AUTH_REQUIRED'
                  ? '此渠道需要授权。'
                  : null}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {panDists
              .slice()
              .sort(
                (a, b) =>
                  Number(b.confirmedRelease?.id === selected?.id) -
                  Number(a.confirmedRelease?.id === selected?.id),
              )
              .map((d) => (
                <div key={d.id} className="max-w-full">
                  <a
                    href={`/go/pan/${d.id}${sourceRef ? `?ref=${encodeURIComponent(sourceRef)}` : ''}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center whitespace-nowrap border border-[var(--color-border)] bg-[var(--color-card-background)] px-4 py-2 text-sm font-medium text-[var(--color-foreground)] no-underline transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)]"
                  >
                    {PAN_PROVIDER_LABELS[d.provider] ?? '网盘'}
                    {d.status === 'AUTH_REQUIRED' ? '（需授权）' : ''}
                    {d.accessCode ? ` · 提取码 ${d.accessCode}` : ''}
                  </a>
                  <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                    {d.confirmedRelease
                      ? '已确认 ' +
                        d.confirmedRelease.tag +
                        (selected && selected.id !== d.confirmedRelease.id
                          ? ' · 所选版本待确认'
                          : '')
                      : '版本待确认'}
                  </p>
                  <DownloadFeedback pan={d.id} siteKey={siteKey} />
                </div>
              ))}
          </div>
        </section>
      )}

      {/* 下载渠道后(引流) */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.DOWNLOAD_AFTER_CHANNELS} path="/download" />

      <RelatedSoftware domain={site.domain} />
    </SiteShell>
  );
}
