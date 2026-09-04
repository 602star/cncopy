import type { ReactNode } from 'react';
import Link from 'next/link';
import type { ResolvedSite } from '@cncopy/site-config';
import { umamiConfigFor } from '@cncopy/site-config';
import { buildSiteJsonLd, buildPageJsonLd, type BreadcrumbItem } from '@/lib/structured-data';
import { isPreviewRequest } from '@/lib/site-context';
import { AdSlotKey } from '@cncopy/shared';
import { themeToCssVars, themeDarkToCssVars, parseTheme } from '@cncopy/ui';
import AdSlot from './AdSlot';
import BackToTop from './BackToTop';
import { BrandLogo } from './BrandLogo';
import { DesktopNav } from './NavLinks';
import { MobileNav } from './MobileNav';
import ThemeToggle from './ThemeToggle';

/** 品牌色(亮/暗两种模式共用,用户切换主题时保持不变)。 */
const BRAND_VAR_KEYS = [
  '--color-primary',
  '--color-primary-foreground',
  '--color-accent',
  '--color-accent-foreground',
  '--radius',
] as const;

/** 表面色(亮色注入 :root[data-theme='light'],暗色由 themeDarkToCssVars 注入)。 */
const SURFACE_VAR_KEYS = [
  '--color-background',
  '--color-card-background',
  '--color-foreground',
  '--color-muted-foreground',
  '--color-border',
] as const;

function buildThemeStyle(css: Record<string, string>, darkCss: Record<string, string>): string {
  const brand = BRAND_VAR_KEYS.map((k) => `${k}:${css[k]}`).join(';');
  const surface = SURFACE_VAR_KEYS.map((k) => `${k}:${css[k]}`).join(';');
  const dark = SURFACE_VAR_KEYS.map((k) => `${k}:${darkCss[k]}`).join(';');
  return `:root{${brand}}:root[data-theme='light']{${surface}}:root[data-theme='dark']{${dark}}`;
}

/** 站点级外壳: 统一品牌头/尾，主题色注入，内容按站点隔离。 */
export default async function SiteShell({
  site,
  breadcrumb,
  path,
  children,
}: {
  site: ResolvedSite;
  /** 可选：页面级面包屑，传入后生成 BreadcrumbList JSON-LD */
  breadcrumb?: BreadcrumbItem[];
  /** 可选：当前页面路径(不含 query)，供页脚广告 page_rule 匹配。 */
  path?: string;
  children: ReactNode;
}) {
  const brand = site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
  const jsonLd = breadcrumb
    ? buildPageJsonLd(site, breadcrumb)
    : buildSiteJsonLd(site);
  const umami = umamiConfigFor(site);
  const isPreview = await isPreviewRequest();

  // 主题色 CSS 变量:品牌色常驻,表面色随亮/暗切换。
  const theme = parseTheme(site.theme);
  const cssVars = themeToCssVars(theme);
  const darkCssVars = themeDarkToCssVars(theme);
  const themeStyle = buildThemeStyle(cssVars, darkCssVars);

  const year = new Date().getFullYear();
  const brandInitial = (brand.charAt(0) || 'C').toUpperCase();

  return (
    <div className="flex min-h-screen flex-col">
      <style dangerouslySetInnerHTML={{ __html: themeStyle }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {umami ? (
        <script defer src={umami.scriptUrl} data-website-id={umami.websiteId} />
      ) : null}

      {/* 预览模式提示条(仅预览态渲染,退出链接触发中间件清 cookie) */}
      {isPreview ? (
        <div className="border-b border-[var(--color-primary)]/40 bg-[var(--color-primary)]/10 px-4 py-2">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm">
            <span className="font-data text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
              预览模式 · Preview
            </span>
            <span className="text-[var(--color-muted-foreground)]">
              当前展示的是预览内容,退出后回到正式站点
            </span>
            <a
              href="?preview="
              className="font-semibold text-[var(--color-primary)] underline underline-offset-2 hover:opacity-80"
            >
              退出预览
            </a>
          </div>
        </div>
      ) : null}

      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-[var(--color-border)] bg-[var(--color-background)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-6 px-4 sm:px-6">
          <Link href="/" className="group flex shrink-0 items-center gap-2.5 no-underline">
            <BrandLogo
              src={site.logoUrl}
              alt={brand}
              className="h-8 w-8 shrink-0 object-contain"
              fallback={
                <span className="flex h-8 w-8 items-center justify-center bg-[var(--color-primary)] text-[var(--color-primary-foreground)]">
                  <span className="font-data text-sm font-bold">{brandInitial}</span>
                </span>
              }
            />
            <span className="flex flex-col leading-none">
              <span className="text-[15px] font-bold tracking-tight text-[var(--color-foreground)] transition-colors group-hover:text-[var(--color-primary)]">
                {brand}
              </span>
              <span className="font-data mt-1 text-[10px] tracking-wide text-[var(--color-muted-foreground)]">
                {site.domain}
              </span>
            </span>
          </Link>
          {/* Desktop nav */}
          <DesktopNav />
          {/* Mobile hamburger */}
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <MobileNav />
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <div className="animate-fade-in">{children}</div>
      </main>

      {/* Footer Ad(横向横幅) */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.FOOTER_PROMO} path={path} />

      {/* Footer */}
      <footer className="border-t border-[var(--color-border)] bg-[var(--color-card-background)]">
        <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
          <div className="grid gap-8 sm:grid-cols-3">
            <div>
              <div className="flex items-center gap-2">
                <BrandLogo
                  src={site.logoUrl}
                  alt={brand}
                  className="h-6 w-6 shrink-0 object-contain"
                  fallback={
                    <span className="flex h-6 w-6 items-center justify-center bg-[var(--color-primary)] text-[var(--color-primary-foreground)]">
                      <span className="font-data text-[11px] font-bold">{brandInitial}</span>
                    </span>
                  }
                />
                <span className="text-sm font-bold text-[var(--color-foreground)]">{brand}</span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-muted-foreground)]">
                安全、稳定的软件下载与版本更新。
              </p>
              <p className="font-data mt-3 text-xs text-[var(--color-muted-foreground)]">{site.domain}</p>
            </div>
            <div>
              <p className="font-data mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">
                导航
              </p>
              <ul className="space-y-2 text-sm">
                <li><Link href="/download" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">下载</Link></li>
                <li><Link href="/releases" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">更新日志</Link></li>
                <li><Link href="/install" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">安装指南</Link></li>
                <li><Link href="/faq" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">常见问题</Link></li>
              </ul>
            </div>
            <div>
              <p className="font-data mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">
                关于
              </p>
              <ul className="space-y-2 text-sm">
                <li><Link href="/about" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">关于本站</Link></li>
                <li><Link href="/privacy" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">隐私政策</Link></li>
                <li><Link href="/contact" className="text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-primary)]">联系我们</Link></li>
              </ul>
            </div>
          </div>
          <div className="mt-8 flex flex-col items-start justify-between gap-2 border-t border-[var(--color-border)] pt-6 text-xs text-[var(--color-muted-foreground)] sm:flex-row sm:items-center">
            <span>© {year} {brand}. 保留所有权利。</span>
            <span className="font-data">{site.domain}</span>
          </div>

          {/* 赞助商墙(合作伙伴 logo 网格) */}
          <AdSlot siteId={site.id} slotKey={AdSlotKey.FOOTER_SPONSORS} path={path} />
        </div>
      </footer>

      {/* 弹窗广告(全站,客户端延时 + 频控) */}
      <AdSlot siteId={site.id} slotKey={AdSlotKey.POPUP} path={path} />

      <BackToTop />
    </div>
  );
}
