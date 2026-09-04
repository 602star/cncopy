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
import { buildSiteMetadata } from '@/lib/metadata';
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

/** 区块标题:等宽编号 + 标题 + 分隔线(档案目录风格)。 */
function SectionHeader({ index, title }: { index: string; title: string }) {
  return (
    <div className="mb-6 flex items-baseline gap-3">
      <span className="font-data text-sm font-semibold text-[var(--color-primary)]">{index}</span>
      <h2 className="text-xl font-bold tracking-tight text-[var(--color-foreground)]">{title}</h2>
      <span className="h-px flex-1 self-center bg-[var(--color-border)]" />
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
  const content = await loadSiteContent({ id: site.id, slug: site.slug });
  const releases = await listPublicReleases(site.projectId);
  const latest = releases[0];
  const brand = site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
  const heroTitle = content.home.heroTitle || `${brand} 官方中文站`;
  const heroSubtitle = content.home.heroSubtitle || '安全、稳定的软件下载与版本更新。';
  const heroImage = content.home.heroImage || undefined;
  const breadcrumb: BreadcrumbItem[] = [{ name: '首页' }];
  const brandInitial = (brand.charAt(0) || 'C').toUpperCase();

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/">
      {/* Hero —— 左右两栏:左文右图(品牌图标) */}
      <section className="relative border-b border-[var(--color-border)] pb-14 pt-8 sm:pb-20 sm:pt-14">
        {heroImage && (
          <div
            className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-[0.04]"
            style={{ backgroundImage: `url(${heroImage})` }}
          />
        )}
        <div className="relative grid gap-10 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            {/* 顶部索引行 */}
            <div className="mb-9 flex items-center gap-3">
              <span className="font-data text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--color-muted-foreground)]">
                官方中文站 · Official
              </span>
              <span className="h-px flex-1 bg-[var(--color-border)]" />
              <span className="font-data text-[11px] text-[var(--color-muted-foreground)]">{site.domain}</span>
            </div>

            <h1 className="max-w-4xl text-4xl font-bold leading-[1.05] tracking-tight text-[var(--color-foreground)] sm:text-6xl">
              {heroTitle}
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-[var(--color-muted-foreground)] sm:text-xl">
              {heroSubtitle}
            </p>

            {/* 行动区 + 版本元数据 */}
            <div className="mt-10 flex flex-wrap items-center gap-x-10 gap-y-6">
              <Link
                href="/download"
                className="group inline-flex items-center gap-2.5 bg-[var(--color-primary)] px-7 py-3.5 text-base font-semibold text-[var(--color-primary-foreground)] no-underline transition-colors hover:opacity-90"
              >
                <DownloadIcon className="h-4 w-4" />
                立即下载
              </Link>
              {latest && (
                <div className="flex flex-col gap-1.5">
                  <span className="font-data text-[11px] font-semibold uppercase tracking-[0.15em] text-[var(--color-muted-foreground)]">
                    最新版本 · Latest
                  </span>
                  <Link
                    href={`/releases/${encodeURIComponent(latest.tag)}`}
                    className="font-data text-2xl font-bold text-[var(--color-primary)] no-underline hover:underline"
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

          {/* Hero 视觉区:品牌图标(有 logo 显示 logo,否则回退首字母方块) */}
          <div className="hidden shrink-0 lg:flex">
            <div className="flex h-44 w-44 items-center justify-center overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-7">
              <BrandLogo
                src={site.logoUrl}
                alt={brand}
                className="h-full w-full object-contain"
                fallback={
                  <span className="flex h-full w-full items-center justify-center bg-[var(--color-primary)]/5 text-[var(--color-primary)]">
                    <span className="font-data text-7xl font-bold">{brandInitial}</span>
                  </span>
                }
              />
            </div>
          </div>
        </div>
      </section>

      {/* 最新版本 */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.HOME_AFTER_HERO} path="/" />
      {latest ? (
        <section className="py-10 sm:py-12">
          <SectionHeader index="01" title="最新版本" />
          <div className="border border-[var(--color-border)] border-l-2 border-l-[var(--color-primary)] bg-[var(--color-card-background)] p-6 transition-shadow hover:shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="font-data text-xs uppercase tracking-wider text-[var(--color-muted-foreground)]">
                  {latest.name ?? latest.tag}
                </span>
                <Link
                  href={`/releases/${encodeURIComponent(latest.tag)}`}
                  className="text-lg font-semibold text-[var(--color-foreground)] no-underline hover:text-[var(--color-primary)]"
                >
                  {latest.tag}
                </Link>
                {latest.publishedAt && (
                  <span className="text-sm text-[var(--color-muted-foreground)]">
                    {formatDate(latest.publishedAt)}
                  </span>
                )}
              </div>
              <Link
                href="/releases"
                className="group inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] no-underline hover:underline"
              >
                查看全部
                <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      {/* 功能特性 */}
      {content.home.features.length > 0 ? (
        <section className="py-10 sm:py-12">
          <SectionHeader index="02" title="功能特性" />
          <div className="grid gap-px bg-[var(--color-border)] sm:grid-cols-2 lg:grid-cols-3">
            {content.home.features.map((f, i) => {
              const Icon =
                (f.icon && ICON_MAP[f.icon]) || FEATURE_ICONS[i % FEATURE_ICONS.length]!;
              const idx = String(i + 1).padStart(2, '0');
              return (
                <div key={f.title} className="group bg-[var(--color-card-background)] p-6 transition-colors hover:bg-[var(--color-background)]">
                  <div className="mb-4 flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center bg-[var(--color-primary)]/10 text-[var(--color-primary)] transition-colors group-hover:bg-[var(--color-primary)] group-hover:text-[var(--color-primary-foreground)]">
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

      {/* 三步上手(复用安装页步骤) */}
      {content.install.steps.length > 0 ? (
        <section className="py-10 sm:py-12">
          <SectionHeader index="03" title="快速上手" />
          <div className="grid gap-px bg-[var(--color-border)] sm:grid-cols-3">
            {content.install.steps.map((s, i) => (
              <div key={s.title} className="bg-[var(--color-card-background)] p-6">
                <span className="font-data text-xs font-semibold text-[var(--color-primary)]">
                  STEP {String(i + 1).padStart(2, '0')}
                </span>
                <h3 className="mt-3 text-base font-semibold text-[var(--color-foreground)]">{s.title}</h3>
                {s.body && (
                  <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted-foreground)]">{s.body}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 首页下载区前(合作 Banner) */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.HOME_BEFORE_DOWNLOAD} path="/" />

      {/* 快速链接 */}
      <section className="py-10 sm:py-12">
        <SectionHeader index="04" title="快速开始" />
        <div className="grid gap-px bg-[var(--color-border)] sm:grid-cols-2 lg:grid-cols-4">
          {[
            { href: '/download', label: '下载页面', desc: '选择平台与架构' },
            { href: '/install', label: '安装指南', desc: '分步安装说明' },
            { href: '/faq', label: '常见问题', desc: '快速排障' },
            { href: '/about', label: '关于本站', desc: '了解项目' },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group flex flex-col gap-1 bg-[var(--color-card-background)] p-5 no-underline transition-colors hover:bg-[var(--color-background)]"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-[var(--color-foreground)]">
                {item.label}
                <ArrowRightIcon className="h-3.5 w-3.5 text-[var(--color-muted-foreground)] transition-all group-hover:translate-x-0.5 group-hover:text-[var(--color-primary)]" />
              </span>
              <span className="text-xs text-[var(--color-muted-foreground)]">{item.desc}</span>
            </Link>
          ))}
        </div>
      </section>
    </SiteShell>
  );
}
