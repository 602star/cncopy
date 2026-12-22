'use client';

import { useEffect, useRef, useState } from 'react';
import { ToastContainer } from '@cncopy/ui';
import { AdminSidebar } from './sidebar';
import { CommandPalette } from './_components/CommandPalette';
import { Kbd } from './_components/Kbd';
import { LogoutButton } from './logout-button';

/**
 * 后台应用壳（client）：
 * - 桌面侧栏可折叠（localStorage 记忆）；
 * - 移动端为抽屉式侧栏；
 * - 顶栏：⌘K 快捷入口 + 退出登录；
 * - 全局 ToastContainer（此前只在 4 个页面挂载，多数页面 toast 根本不显示）。
 */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  // 折叠状态持久化（与水合安全：挂载后读取）。
  useEffect(() => {
    const saved = window.localStorage.getItem('admin:sidebar-collapsed');
    if (saved === '1') setCollapsed(true);
  }, []);

  function toggleCollapsed() {
    setCollapsed((v) => {
      window.localStorage.setItem('admin:sidebar-collapsed', v ? '0' : '1');
      return !v;
    });
  }

  return (
    <div className="flex min-h-screen">
      {/* Mobile hamburger */}
      <button
        onClick={() => setMobileOpen(true)}
        className="fixed left-3 top-3.5 z-40 rounded-md p-2 text-[var(--color-muted-foreground)] hover:bg-[var(--color-border)] lg:hidden"
        aria-label="打开菜单"
      >
        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M4 6h16M4 12h16M4 18h16"
          />
        </svg>
      </button>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-[var(--color-overlay)] lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Mobile sidebar（仅展开时挂载，避免桌面端重复渲染侧栏链接触发多余预取） */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 transform flex-col border-r border-[var(--color-border)] bg-[var(--color-card-background)] transition-transform duration-200 lg:hidden ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {mobileOpen && <AdminSidebar collapsed={false} onNavigate={() => setMobileOpen(false)} />}
      </aside>

      {/* Desktop sidebar */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-card-background)] transition-[width] duration-200 lg:flex ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        <AdminSidebar collapsed={collapsed} />
        <div className="border-t border-[var(--color-border)] p-2">
          <button
            onClick={toggleCollapsed}
            className="flex w-full items-center justify-center gap-2 rounded-[var(--radius)] px-3 py-2 text-sm font-medium text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-border)] hover:text-[var(--color-foreground)]"
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          >
            <svg
              className={`h-4 w-4 transition-transform ${collapsed ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
              aria-hidden
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="m15 18-6-6 6-6" />
            </svg>
            {!collapsed && '收起侧栏'}
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[var(--color-border)] bg-[var(--color-card-background)] px-4 pl-12 lg:px-6 lg:pl-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => {
                window.dispatchEvent(
                  new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true }),
                );
              }}
              className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-1.5 text-sm text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
              aria-label="打开命令面板"
            >
              <svg
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                viewBox="0 0 24 24"
                aria-hidden
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
                />
              </svg>
              <span className="hidden sm:inline">搜索模块…</span>
              <Kbd>⌘K</Kbd>
            </button>
          </div>
          <LogoutButton />
        </header>
        <main ref={mainRef} className="flex-1 overflow-x-clip p-4 lg:p-6">
          {children}
        </main>
      </div>

      <CommandPalette />
      <ToastContainer />
    </div>
  );
}
