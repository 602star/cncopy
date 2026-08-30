'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const NAV_ITEMS = [
  { href: '/', label: '首页' },
  { href: '/download', label: '下载' },
  { href: '/releases', label: '更新日志' },
  { href: '/install', label: '安装' },
  { href: '/faq', label: '常见问题' },
  { href: '/search', label: '搜索' },
];

/** 判断当前路径是否命中导航项(精确或前缀,首页仅精确)。 */
function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** 桌面端导航,含当前页高亮(档案式:激活项加主色下划线)。 */
export function DesktopNav() {
  const pathname = usePathname();
  return (
    <nav className="hidden flex-1 items-center justify-center gap-1 sm:flex">
      {NAV_ITEMS.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`relative px-3 py-2 text-sm no-underline transition-colors ${
              active
                ? 'font-semibold text-[var(--color-foreground)]'
                : 'font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
            }`}
          >
            {item.label}
            <span
              className={`absolute inset-x-3 -bottom-px h-0.5 transition-colors ${
                active ? 'bg-[var(--color-primary)]' : 'bg-transparent'
              }`}
            />
          </Link>
        );
      })}
    </nav>
  );
}
