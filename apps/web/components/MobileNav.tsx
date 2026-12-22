'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_ITEMS } from './NavLinks';

function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="mobile-nav-menu"
        className="inline-flex items-center justify-center border border-[var(--color-border)] bg-[var(--color-card-background)] p-2 text-[var(--color-muted-foreground)] transition-colors hover:text-[var(--color-foreground)]"
        aria-label="菜单"
      >
        {open ? (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        ) : (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        )}
      </button>

      {open && (
        <div
          id="mobile-nav-menu"
          className="absolute left-0 right-0 top-full border-b-2 border-[var(--color-foreground)] bg-[var(--color-background)] shadow-xl"
        >
          <nav aria-label="移动端导航" className="mx-auto flex max-w-6xl flex-col p-4">
            {NAV_ITEMS.map((item, i) => {
              const active = pendingHref ? pendingHref === item.href : isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => {
                    if (!isActive(pathname, item.href)) setPendingHref(item.href);
                    setOpen(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 border-b border-[var(--color-border)] px-3 py-3 text-sm no-underline transition-colors last:border-b-0 ${
                    active
                      ? 'font-semibold text-[var(--color-primary)]'
                      : 'font-medium text-[var(--color-muted-foreground)] hover:bg-[var(--color-card-background)] hover:text-[var(--color-foreground)]'
                  }`}
                >
                  <span className="font-data text-[10px] text-[var(--color-accent)]">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}