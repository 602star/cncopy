import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AdminSidebar } from './sidebar';
import { CommandPalette } from './_components/CommandPalette';
import { LogoutButton } from './logout-button';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { requireAdminHost } from '@/lib/admin-host';
import '../globals.css';

export const metadata: Metadata = {
  title: 'CnCopy Admin',
  description: '多站点中文软件分发平台 - 中央后台',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // 页面层统一鉴权：覆盖 (admin) 下所有页面（含 'use client' 页面）。
  // 未登录时服务端直接重定向，避免客户端页面先渲染出骨架再靠 API 401 拦截。

  // 1. Host 白名单：非白名单 Host 直接 404（与登录页一致）。
  await requireAdminHost();

  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!(await verifySession(token))) {
    redirect('/login');
  }

  return (
    <>
      <div className="flex min-h-screen">
        <AdminSidebar />

        {/* Main */}
        <div className="flex flex-1 flex-col lg:pl-0">
          <header className="flex h-14 items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-card-background)] px-4 lg:px-6">
            <h1 className="font-data text-sm font-medium text-[var(--color-muted-foreground)] pl-8 lg:pl-0">
              管理后台
            </h1>
            <LogoutButton />
          </header>
          <main className="flex-1 overflow-auto p-4 lg:p-6">{children}</main>
        </div>
      </div>
      <CommandPalette />
    </>
  );
}
