import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { normalizeHostname } from '@cncopy/shared';
import { SETTINGS_KEYS } from '@cncopy/db';
import { deployment } from '@/lib/deployment';
import { getSetting } from '@/lib/settings';
import { DeploymentProvider } from '@/components/DeploymentContext';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { AdminShell } from './admin-shell';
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

  const host = normalizeHostname((await headers()).get('host') ?? '');
  const dbWebOrigin = (await getSetting(SETTINGS_KEYS.ADMIN_WEB_ORIGIN)).trim();
  const config = deployment(
    host,
    process.env.CNCOPY_ENVIRONMENT,
    dbWebOrigin || process.env.ADMIN_WEB_ORIGIN,
  );
  return (
    <DeploymentProvider value={config}>
      <AdminShell>{children}</AdminShell>
    </DeploymentProvider>
  );
}
