'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_GROUPS } from './_nav';

/** 依据 hostname 粗略判断运行环境(仅作界面提示)。 */
function detectEnv(): string {
  if (typeof window === 'undefined') return '生产';
  const h = window.location.hostname;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return '本地';
  if (h.endsWith('.local') || h.includes('.test') || h.includes('staging')) return '预发';
  return '生产';
}

export function AdminSidebar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  // 首屏固定为服务端一致的值，挂载后再根据 hostname 更新，避免水合不匹配。
  const [env, setEnv] = useState('生产');
  useEffect(() => {
    setEnv(detectEnv());
  }, []);

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname.startsWith(href);
  };

  const envBadgeClass =
    env === '生产'
      ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger-soft-foreground)]'
      : env === '预发'
        ? 'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-foreground)]'
        : 'bg-[var(--color-success-soft)] text-[var(--color-success-soft-foreground)]';

  const navContent = (
    <>
      {/* Logo 区:主色方块 + 品牌 + 等宽环境标识 */}
      <div className="flex h-14 items-center justify-between border-b border-[var(--color-border)] px-4">
        <Link href="/" className="flex items-center gap-2.5 no-underline">
          <span className="flex h-7 w-7 items-center justify-center rounded-[var(--radius)] bg-[var(--color-primary)] font-data text-sm font-bold text-[var(--color-primary-foreground)]">
            C
          </span>
          <span className="text-base font-bold tracking-tight text-[var(--color-foreground)]">
            CnCopy
          </span>
        </Link>
        <span className={`rounded px-1.5 py-0.5 font-data text-xs font-medium ${envBadgeClass}`}>
          {env}
        </span>
      </div>
      <nav className="flex-1 overflow-y-auto p-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="mb-4">
            <p className="mb-1 px-3 font-data text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">
              {group.title}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((link) => {
                const active = isActive(link.href);
                const Icon = link.icon;
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      onClick={() => setMobileOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={`relative flex items-center gap-3 rounded-[var(--radius)] px-3 py-2 text-sm no-underline transition-colors ${
                        active
                          ? 'bg-[var(--color-info-soft)] font-semibold text-[var(--color-primary)]'
                          : 'font-medium text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)] hover:text-[var(--color-foreground)]'
                      }`}
                    >
                      {/* 档案式激活左边条 */}
                      <span
                        className={`absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full transition-colors ${
                          active ? 'bg-[var(--color-primary)]' : 'bg-transparent'
                        }`}
                      />
                      <Icon className="h-4 w-4 shrink-0" />
                      {link.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );

  return (
    <>
      {/* Mobile hamburger */}
      <button
        onClick={() => setMobileOpen(true)}
        className="fixed left-4 top-3 z-40 rounded-md p-2 text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)] lg:hidden"
        aria-label="打开菜单"
      >
        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-[var(--color-overlay)] lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Mobile sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 transform flex-col border-r border-[var(--color-border)] bg-[var(--color-card-background)] transition-transform duration-200 lg:hidden ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {navContent}
      </aside>

      {/* Desktop sidebar */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-card-background)] lg:flex">
        {navContent}
      </aside>
    </>
  );
}
