'use client';

import { useEffect, useState } from 'react';
import { useDeployment } from '@/components/DeploymentContext';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_GROUPS } from './_nav';

export function AdminSidebar({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const { label: env } = useDeployment();

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname.startsWith(href);
  };

  const envBadgeClass =
    env === '生产'
      ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger-soft-foreground)]'
      : env === '预发' || env === '测试' || env === '内网'
        ? 'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-foreground)]'
        : 'bg-[var(--color-success-soft)] text-[var(--color-success-soft-foreground)]';

  return (
    <>
      {/* Logo 区:主色方块 + 品牌 + 等宽环境标识 */}
      <div
        className={`flex h-14 shrink-0 items-center border-b border-[var(--color-border)] ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 no-underline"
          title={collapsed ? 'CnCopy' : undefined}
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--color-primary)] font-data text-sm font-bold text-[var(--color-primary-foreground)]">
            C
          </span>
          {!collapsed && (
            <span className="text-base font-bold tracking-tight text-[var(--color-foreground)]">
              CnCopy
            </span>
          )}
        </Link>
        {!collapsed && (
          <span className={`rounded px-1.5 py-0.5 font-data text-xs font-medium ${envBadgeClass}`}>
            {env}
          </span>
        )}
      </div>
      <nav className="flex-1 overflow-y-auto p-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="mb-4">
            <p
              className={`mb-1 px-3 font-data text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] ${
                collapsed ? 'text-center' : ''
              }`}
            >
              {collapsed ? '·' : group.title}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((link) => {
                const active = pendingHref ? pendingHref === link.href : isActive(link.href);
                const pending = pendingHref === link.href && !isActive(link.href);
                const Icon = link.icon;
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      prefetch={link.prefetch ?? false}
                      onClick={() => {
                        if (!isActive(link.href)) setPendingHref(link.href);
                        onNavigate?.();
                      }}
                      aria-current={active ? 'page' : undefined}
                      aria-busy={pending || undefined}
                      title={collapsed ? link.label : undefined}
                      className={`relative flex items-center gap-3 rounded-[var(--radius)] px-3 py-2 text-sm no-underline transition-colors ${
                        collapsed ? 'justify-center px-2' : ''
                      } ${
                        active
                          ? 'bg-[var(--color-info-soft)] font-semibold text-[var(--color-primary)]'
                          : 'font-medium text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)] hover:text-[var(--color-foreground)]'
                      } ${pending ? 'opacity-80' : ''}`}
                    >
                      {/* 档案式激活左边条 */}
                      <span
                        className={`absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full transition-colors ${
                          active ? 'bg-[var(--color-primary)]' : 'bg-transparent'
                        } ${pending ? 'animate-pulse' : ''}`}
                      />
                      <Icon className="h-4 w-4 shrink-0" />
                      {!collapsed && link.label}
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
}
