import type { ReactNode } from 'react';
import { requireAdminHost } from '@/lib/admin-host';

/**
 * 登录页服务端守卫：非白名单 Host 一律 404，
 * 防止多域名环境下任意域名都能看到管理后台登录页。
 */
export default async function LoginLayout({ children }: { children: ReactNode }) {
  await requireAdminHost();
  return <>{children}</>;
}
