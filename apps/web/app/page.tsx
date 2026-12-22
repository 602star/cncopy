import type { Metadata } from 'next';
import Link from 'next/link';
import SiteShell from '@/components/SiteShell';
import AdSlot from '@/components/AdSlot';
import { BrandLogo } from '@/components/BrandLogo';
import {
  DownloadIcon,
  ShieldIcon,
  ZapIcon,
  RocketIcon,
  StarIcon,
  RefreshIcon,
  ArrowRightIcon,
  SearchIcon,
  SmartphoneIcon,
  DatabaseIcon,
  HeartIcon,
  LockIcon,
  ImageIcon,
  CodeIcon,
} from '@/components/icons';
import { formatDate } from '@/lib/format';
import { adaptiveGridCols } from '@/lib/grid-cols';
import { buildSiteMetadata } from '@/lib/metadata';
import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { downloadEntries, releaseInfo } from '@/lib/download-entry';
import { listPublicReleases } from '@/lib/releases';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';
import { AdSlotKey } from '@cncopy/shared';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site);
}

/** 区块标题:期刊目录风 - 等宽编号 + 标题 + 双线分隔。 */
function SectionHeader({ index, title }: { index: string; title: string }) {
  return (
    <div className="mb-7">
      <div className="flex items-baseline gap-3">
        <span className="font-data text-sm font-bold text-[var(--color-accent)]">{index}</span>
        <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--color-foreground)]">{title}</h2>
        <span className="h-px flex-1 self-center bg-[var(--color-border)]" />
        <span className="font-data hidden text-[10px] uppercase tracking-[0.2em] text-[var(--color-muted-foreground)] sm:inline">
          §{index}
        </span>
      </div>
      <div className="mt-1.5 h-0.5 w-10 bg-[var(--color-accent)]" />
    </div>
  );
}

type IconComponent = typeof DownloadIcon;

/** 特性卡片的语义图标映射(content.home.features[].icon 可选键)。 */
const ICON_MAP: Record<string, IconComponent> = {
  download: DownloadIcon,
  shield: ShieldIcon,
  zap: ZapIcon,
  rocket: RocketIcon,
  star: StarIcon,
  refresh: RefreshIcon,
  search: SearchIcon,
  smartphone: SmartphoneIcon,
  database: DatabaseIcon,
  heart: HeartIcon,
  lock: LockIcon,
  image: ImageIcon,
  code: CodeIcon,
};

/** 默认循环图标(未指定 icon 键时按索引回退)。 */
const FEATURE_ICONS: IconComponent[] = [
  DownloadIcon,
  ShieldIcon,
  ZapIcon,
  RocketIcon,
  StarIcon,
  RefreshIcon,
];

export default async function Home() {
  const site = await requirePrimarySite();
  const [content, releases] = await Promise.all([
    loadSiteContent({ id: site.id, slug: site.slug }),
    listPublicReleases(site.projectId, 'latest'),
  ]);
  const latest = releases[0];
  const entry = downloadEntries(createDb(getPool()), [site.id]).get(site.id) ?? releaseInfo(latest?.tag ?? null);
  const brand = site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
  const heroTitle = content.home.heroTitle || `${brand} 官方中文站`;
  const heroSubtitle = content.home.heroSubtitle || '安全、稳定的软件下载与版本更新。';
  const heroImage = content.home.heroImage || undefined;
  const breadcrumb: BreadcrumbItem[] = [{ name: '首页' }];
  const brandInitial = (brand.charAt(0) || 'C').toUpperCase();

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/">
      {/* Hero —— 期刊封面式:左侧大字标题 + 右侧品牌图版 */}
      <section className="relative border-b-2 border-[var(--color-foreground)] pb-16 pt-10 sm:pt-16">
        {heroImage && (
          <div
            className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-[0.04]"
            style={{ backgroundImage: `url(${heroImage})` }}
          />
        )}
        <div className="relative grid gap-12 lg:grid-cols-[1fr_320px] lg:items-center">
          <div>
            {/* 期刊眉线:栏目标签 + 域名 */}
            <div className="reveal reveal-1 mb-8 flex items-center gap-3">
              <span className="border border-[var(--color-accent)] px-2 py-0.5 font-data text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--color-accent)]">
                官方中文站
              </span>
              <span className="h-px flex-1 bg-[var(--color-border)]" />
              <span className="font-data text-[11px] tracking-wide text-[var(--color-muted-foreground)]">{site.domain}</span>
            </div>

            <h1 className="reveal reveal-2 font-display max-w-4xl text-4xl font-bold leading-[1.08] tracking-tight text-[var(--color-foreground)] sm:text-6xl">
              {heroTitle}
              <span className="text-[var(--color-accent)]">.</span>
            </h1>
            <p className="reveal reveal-3 mt-6 max-w-2xl border-l-2 border-[var(--color-primary)] pl-5 text-lg leading-relaxed text-[var(--color-muted-foreground)]">
              {heroSubtitle}
            </p>

            <form action="/search" className="mt-7 flex max-w-xl items-center border border-[var(--color-foreground)] bg-[var(--color-card-background)]">
              <input type="search" name="q" maxLength={128} aria-label="搜索软件与本站内容" placeholder="查软件、版本、教程…" className="min-w-0 flex-1 px-3 py-3 text-base" />
              <button className="shrink-0 border-l border-[var(--color-foreground)] px-4 py-3 text-sm font-semibold hover:text-[var(--color-primary)]">搜索总览 →</button>
            </form>
            {/* 行动区 + 版本元数据 */}
            <div className="reveal reveal-4 mt-10 flex flex-wrap items-center gap-x-10 gap-y-6">
              <Link
                href={entry.href}
                className="btn-hard inline-flex items-center gap-2.5 bg-[var(--color-primary)] px-7 py-3.5 text-base font-semibold text-[var(--color-primary-foreground)] no-underline"
              >
                {entry.available ? <DownloadIcon className="h-4 w-4" /> : <ArrowRightIcon className="h-4 w-4" />}
                {entry.label}
              </Link>
              {latest?.issueNote&&<p role="status" className="border-l-4 border-amber-500 p-3">{latest.tag} 建议暂缓升级。{latest.issueNote}</p>}
              {latest && (
                <div className="flex flex-col gap-1">
                  <span className="font-data text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--color-muted-foreground)]">
                    最新版本 · Latest
                  </span>
                  <Link
                    href={`/releases/${encodeURIComponent(latest.tag)}`}
                    className="font-data text-2xl font-bold text-[var(--color-foreground)] no-underline hover:text-[var(--color-primary)]"
                  >
                    {latest.tag}
                  </Link>
                  {latest.publishedAt && (
                    <span className="text-sm text-[var(--color-muted-foreground)]">
                      {formatDate(latest.publishedAt)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Hero 视觉区:品牌图版(圆点底纹 + 硬边框) */}
          <div className="reveal reveal-3 hidden shrink-0 lg:block">
            <div className="relative">
              <div className="plate-dots absolute -left-4 -top-4 h-full w-full border border-[var(--color-border)]" />
              <div className="relative flex h-52 w-52 items-center justify-center border-2 border-[var(--color-foreground)] bg-[var(--color-card-background)] p-8">
                <BrandLogo
                  src={site.logoUrl}
                  alt={brand}
                  className="h-full w-full object-contain"
                  fallback={
                    <span className="flex h-full w-full items-center justify-center bg-[var(--color-primary)]/10 text-[var(--color-primary)]">
                      <span className="font-display text-8xl font-bold">{brandInitial}</span>
                    </span>
                  }
                />
              </div>
              <span className="font-data absolute -bottom-3 -right-3 bg-[var(--color-accent)] px-2 py-1 text-[10px] font-bold uppercase tracking-widest text-[var(--color-accent-foreground)]">
                Official
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 首页 Hero 后广告位 */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.HOME_AFTER_HERO} path="/" />

      {/* 最新版本 + 快速上手合并为双栏:左版本右步骤；仅有一侧有内容时自动撑满 */}
      {latest || content.install.steps.length > 0 ? (
        <section
          className={`grid gap-10 py-12 ${latest && content.install.steps.length > 0 ? 'lg:grid-cols-[1.2fr_1fr]' : 'grid-cols-1'}`}
        >
          {latest ? (
            <div>
            <SectionHeader index="01" title="最新版本" />
            <Link
              href={`/releases/${encodeURIComponent(latest.tag)}`}
              className="group block border-2 border-[var(--color-border)] bg-[var(--color-card-background)] p-6 no-underline transition-colors hover:border-[var(--color-foreground)]"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-2">
                  <span className="font-data text-xs uppercase tracking-wider text-[var(--color-muted-foreground)]">
                    {latest.name ?? latest.tag}
                  </span>
                  <span className="font-data text-3xl font-bold text-[var(--color-foreground)] transition-colors group-hover:text-[var(--color-primary)]">
                    {latest.tag}
                  </span>
                  {latest.publishedAt && (
                    <span className="text-sm text-[var(--color-muted-foreground)]">
                      {formatDate(latest.publishedAt)}
                    </span>
                  )}
                </div>
                <ArrowRightIcon className="mt-1 h-5 w-5 text-[var(--color-muted-foreground)] transition-all group-hover:translate-x-1 group-hover:text-[var(--color-primary)]" />
              </div>
            </Link>
            <Link
              href="/releases"
              className="link-sweep mt-4 inline-block text-sm font-medium text-[var(--color-primary)] no-underline"
            >
              查看全部版本 →
            </Link>
          </div>
        ) : null}

        {/* 快速上手(复用安装页步骤) */}
        {content.install.steps.length > 0 ? (
          <div>
            <SectionHeader index="02" title="快速上手" />
            <ol className="border-t border-[var(--color-border)]">
              {content.install.steps.map((s, i) => (
                <li key={s.title} className="group flex gap-4 border-b border-[var(--color-border)] py-4">
                  <span className="font-data mt-0.5 text-sm font-bold text-[var(--color-accent)]">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div>
                    <h3 className="text-base font-semibold text-[var(--color-foreground)]">{s.title}</h3>
                    {s.body && (
                      <p className="mt-1 text-sm leading-relaxed text-[var(--color-muted-foreground)]">{s.body}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        </section>
      ) : null}

      {/* 功能特性 */}
      {content.home.features.length > 0 ? (
        <section className="border-t border-[var(--color-border)] py-12">
          <SectionHeader index="03" title="功能特性" />
          <div
            className={`grid border-t border-l border-[var(--color-border)] ${adaptiveGridCols(content.home.features.length, 4)}`}
          >
            {content.home.features.map((f, i) => {
              const Icon =
                (f.icon && ICON_MAP[f.icon]) || FEATURE_ICONS[i % FEATURE_ICONS.length]!;
              const idx = String(i + 1).padStart(2, '0');
              return (
                <div
                  key={f.title}
                  className="group relative border-r border-b border-[var(--color-border)] bg-[var(--color-card-background)] p-6 transition-colors hover:bg-[var(--color-background)]"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center border border-[var(--color-border)] bg-[var(--color-primary)]/5 text-[var(--color-primary)] transition-colors group-hover:border-[var(--color-primary)]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="font-data text-xs text-[var(--color-muted-foreground)]">{idx}</span>
                  </div>
                  <h3 className="mb-1.5 text-base font-semibold text-[var(--color-foreground)]">{f.title}</h3>
                  {f.body && (
                    <p className="text-sm leading-relaxed text-[var(--color-muted-foreground)]">{f.body}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 首页下载区前(合作 Banner) */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.HOME_BEFORE_DOWNLOAD} path="/" />

      {/* 快速链接 */}
      <section className="border-t-2 border-[var(--color-foreground)] py-12">
        <SectionHeader index="04" title="快速开始" />
        <div className="grid gap-px border-2 border-[var(--color-foreground)] bg-[var(--color-foreground)] sm:grid-cols-2 lg:grid-cols-3">
          {[
            { href: entry.href, label: entry.available ? '下载页面' : '版本与教程', desc: entry.available ? '查看可用渠道' : '安装包待发布' },
            { href: '/install', label: '安装指南', desc: '分步安装说明' },
            { href: '/guides', label: '使用教程', desc: '教程与对比' },
            { href: '/releases', label: '更新日志', desc: '版本历史' },
            { href: '/faq', label: '常见问题', desc: '快速排障' },
            { href: '/about', label: '关于本站', desc: '了解项目' },
          ].map((item, i) => (
            <Link
              key={item.href}
              href={item.href}
              className="group relative flex flex-col gap-1.5 bg-[var(--color-background)] p-6 no-underline transition-colors hover:bg-[var(--color-accent)]/5"
            >
              <span className="font-data mb-3 text-[10px] font-bold uppercase tracking-widest text-[var(--color-accent)]">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="flex items-center gap-2 text-base font-semibold text-[var(--color-foreground)]">
                {item.label}
                <ArrowRightIcon className="h-3.5 w-3.5 text-[var(--color-muted-foreground)] transition-all group-hover:translate-x-1 group-hover:text-[var(--color-accent)]" />
              </span>
              <span className="text-xs text-[var(--color-muted-foreground)]">{item.desc}</span>
            </Link>
          ))}
        </div>
      </section>
    </SiteShell>
  );
}
