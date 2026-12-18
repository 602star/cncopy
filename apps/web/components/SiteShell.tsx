import { cookies } from 'next/headers';
import { createDb } from '@cncopy/db';
import { memberMailConfig } from '@cncopy/services';
import { getPool } from '@/lib/db';
import { MEMBER_COOKIE } from '@/lib/member';
import { MemberProvider } from './MemberPanel';
import { cache, type ReactNode } from 'react';
import Link from 'next/link';
import type { ResolvedSite } from '@cncopy/site-config';
import { descriptionOf, umamiConfigFor } from '@cncopy/site-config';
import {
  buildSiteJsonLd,
  buildPageJsonLd,
  inferOperatingSystems,
  isFreeOpenSourceLicense,
  type BreadcrumbItem,
} from '@/lib/structured-data';
import { listPublicAssetNames } from '@/lib/releases';
import { isPreviewRequest } from '@/lib/site-context';
import { AdSlotKey } from '@cncopy/shared';
import { resolveAppSecret } from '@cncopy/shared/app-secret';
import { themeToCssVars, themeDarkToCssVars, parseTheme, ToastContainer } from '@cncopy/ui';
import Announcement from './Announcement';
import AdSlot from './AdSlot';
import BackToTop from './BackToTop';
import { BrandLogo } from './BrandLogo';
import { DesktopNav } from './NavLinks';
import { MobileNav } from './MobileNav';
import ThemeToggle from './ThemeToggle';

/** 每站点缓存一次 assets→OS 推断（同一请求内多组件共享，避免重复查询）。 */
const inferOperatingSystemsForSite = cache(async (projectId: number): Promise<string[]> => {
  return inferOperatingSystems(await listPublicAssetNames(projectId));
});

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

/** 站点级外壳: 期刊式报头/报尾,主题色注入,内容按站点隔离。 */
export default async function SiteShell({
  site,
  breadcrumb,
  path,
  extraJsonLd,
  children,
}: {
  site: ResolvedSite;
  /** 可选：页面级面包屑，传入后生成 BreadcrumbList JSON-LD */
  breadcrumb?: BreadcrumbItem[];
  /** 可选：当前页面路径(不含 query)，供页脚广告 page_rule 匹配。 */
  path?: string;
  /** 可选：页面级附加 JSON-LD（FAQPage / Article 等），合并进同一 @graph。 */
  extraJsonLd?: Record<string, unknown>[];
  children: ReactNode;
}) {
  const brand = site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
  // 页脚「官方」列：官网 / GitHub / 文档（仅渲染已配置的链接，follow 不 nofollow）。
  const officialLinks = [
    site.officialUrl ? { label: '官方网站', href: site.officialUrl } : null,
    site.githubOwner && site.githubRepo
      ? { label: 'GitHub', href: `https://github.com/${site.githubOwner}/${site.githubRepo}` }
      : null,
    site.docsUrl ? { label: '官方文档', href: site.docsUrl } : null,
  ].filter((x): x is { label: string; href: string } => x !== null);
  const operatingSystem = await inferOperatingSystemsForSite(site.projectId);
  const siteOpts = { operatingSystem, offersFree: isFreeOpenSourceLicense(site.licenseName) };
  const jsonLd = breadcrumb || extraJsonLd?.length
    ? buildPageJsonLd(site, breadcrumb ?? [], extraJsonLd, siteOpts)
    : buildSiteJsonLd(site, siteOpts);
  const account = path === '/account';
  const umami = !account && umamiConfigFor(site);
  const isPreview = await isPreviewRequest();
  const signedIn = !isPreview && (await cookies()).has(MEMBER_COOKIE);
  const updates = !isPreview && !!memberMailConfig(createDb(getPool()), 'updates');
  const active = !isPreview && !!(memberMailConfig(createDb(getPool())) && resolveAppSecret('ticket'));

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
      {/* 全局 Toast 容器（复制校验值/直链等操作反馈，此前仅调 showToast 未挂容器） */}
      <ToastContainer />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd)
            .replace(/</g, '\\u003c')
            .replace(/\u2028/g, '\\u2028')
            .replace(/\u2029/g, '\\u2029'),
        }}
      />
      {umami ? (
        <script defer src={umami.scriptUrl} data-website-id={umami.websiteId} />
      ) : null}

      {/* 预览模式提示条(仅预览态渲染,退出链接触发中间件清 cookie) */}
      {isPreview ? (
        <div className="border-b-2 border-[var(--color-accent)] bg-[var(--color-accent)]/10 px-4 py-2">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm">
            <span className="font-data text-xs font-semibold uppercase tracking-widest text-[var(--color-accent)]">
              预览 · Preview
            </span>
            <span className="text-[var(--color-muted-foreground)]">
              当前展示的是预览内容,退出后回到正式站点
            </span>
            <a
              href="?preview="
              className="font-semibold text-[var(--color-accent)] underline underline-offset-2 hover:opacity-80"
            >
              退出预览
            </a>
          </div>
        </div>
      ) : null}

      {site.announcement && <Announcement siteId={site.id} notice={site.announcement} />}
      {/* 期刊式报头:细顶线 + 品牌字标 + 导航 */}
      <header className="sticky top-0 z-50 border-b border-[var(--color-foreground)]/80 bg-[var(--color-background)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <Link href="/" className="group flex min-w-0 items-center gap-2 no-underline">
            <BrandLogo
              src={site.logoUrl}
              alt={brand}
              className="h-9 w-9 shrink-0 object-contain"
              priority
              fallback={
                <span className="flex h-9 w-9 items-center justify-center border border-[var(--color-foreground)] bg-[var(--color-foreground)] text-[var(--color-background)]">
                  <span className="font-display text-sm font-bold">{brandInitial}</span>
                </span>
              }
            />
            <span className="flex min-w-0 flex-col leading-none">
              <span className="truncate font-display text-[17px] font-bold tracking-tight text-[var(--color-foreground)] transition-colors group-hover:text-[var(--color-primary)]">
                {brand}
              </span>
              <span className="truncate font-data mt-1 text-[10px] tracking-[0.08em] text-[var(--color-muted-foreground)]">
                {site.domain}
              </span>
            </span>
          </Link>
          {/* Desktop nav */}
          <DesktopNav />
          {/* Mobile hamburger + theme */}
          <div className="flex shrink-0 items-center gap-1">
            {(active || signedIn) && <Link href="/account" className="mr-1 whitespace-nowrap text-sm font-semibold text-[var(--color-primary)]">{signedIn ? '我的' : '登录'}</Link>}
            <ThemeToggle />
            <MobileNav />
          </div>
        </div>
      </header>

      {/* Main:双栏边界 - 主内容 + 右侧装订线刻度 */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6">
        <MemberProvider updates={updates} active={active} signedIn={signedIn && (account || path === '/download' || !!path?.startsWith('/releases/'))}>
          <div className="animate-fade-in">{children}</div>
        </MemberProvider>
      </main>

      {/* Footer Ad(横向横幅) */}
      {!account && <AdSlot siteId={site.id} slotKey={AdSlotKey.FOOTER_PROMO} path={path} />}

      {/* 期刊式报尾 */}
      <footer className="border-t-2 border-[var(--color-foreground)] bg-[var(--color-card-background)]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className={`grid gap-10 ${officialLinks.length > 0 ? 'md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]' : 'md:grid-cols-[1.4fr_1fr_1fr_1fr]'}`}>
            <div>
              <div className="flex items-center gap-2.5">
                <BrandLogo
                  src={site.logoUrl}
                  alt={brand}
                  className="h-7 w-7 shrink-0 object-contain"
                  fallback={
                    <span className="flex h-7 w-7 items-center justify-center border border-[var(--color-foreground)] bg-[var(--color-foreground)] text-[var(--color-background)]">
                      <span className="font-display text-[11px] font-bold">{brandInitial}</span>
                    </span>
                  }
                />
                <span className="font-display text-base font-bold text-[var(--color-foreground)]">{brand}</span>
              </div>
              <p className="mt-4 max-w-xs text-sm leading-relaxed text-[var(--color-muted-foreground)]">
                {descriptionOf(site)}
              </p>
              <p className="font-data mt-4 text-xs tracking-wide text-[var(--color-muted-foreground)]">
                {site.domain}
              </p>
            </div>
            <div>
              <p className="font-data mb-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--color-foreground)]">
                下载 / Downloads
              </p>
              <ul className="space-y-2.5 text-sm">
                <li><Link href="/download" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">下载页面</Link></li>
                <li><Link href="/install" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">安装指南</Link></li>
                <li><Link href="/releases" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">更新日志</Link></li>
              </ul>
            </div>
            <div>
              <p className="font-data mb-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--color-foreground)]">
                支持 / Support
              </p>
              <ul className="space-y-2.5 text-sm">
                <li><Link href="/guides" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">使用教程</Link></li>
                <li><Link href="/faq" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">常见问题</Link></li>
                <li><Link href="/search" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">站内搜索</Link></li>
                <li><Link href="/contact" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">联系我们</Link></li>
              </ul>
            </div>
            <div>
              <p className="font-data mb-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--color-foreground)]">
                关于 / About
              </p>
              <ul className="space-y-2.5 text-sm">
                <li><Link href="/about" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">关于本站</Link></li>
                <li><Link href="/privacy" className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]">隐私政策</Link></li>
              </ul>
            </div>
            {officialLinks.length > 0 ? (
              <div>
                <p className="font-data mb-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--color-foreground)]">
                  官方 / Official
                </p>
                <ul className="space-y-2.5 text-sm">
                  {officialLinks.map((l) => (
                    <li key={l.href}>
                      <a
                        href={l.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="link-sweep text-[var(--color-muted-foreground)] no-underline hover:text-[var(--color-foreground)]"
                      >
                        {l.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-[var(--color-border)] pt-6 text-xs text-[var(--color-muted-foreground)] sm:flex-row sm:items-center">
            <span>© {year} {brand}. 保留所有权利。</span>
            <span className="font-data tracking-wide">{site.domain}</span>
          </div>

          {/* 赞助商墙(合作伙伴 logo 网格) */}
          {!account && <AdSlot siteId={site.id} slotKey={AdSlotKey.FOOTER_SPONSORS} path={path} />}
        </div>
      </footer>

      {/* 弹窗广告(全站,客户端延时 + 频控) */}
      {!account && <AdSlot siteId={site.id} slotKey={AdSlotKey.POPUP} path={path} />}

      <BackToTop />
    </div>
  );
}
