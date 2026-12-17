'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { Deployment } from '@/lib/deployment';

const DeploymentContext = createContext<Deployment>({ label: '未配置', webOrigin: null });

// 让 Provider 的属性访问留在客户端模块内，服务端布局只传递可序列化的配置。
export function DeploymentProvider({
  value,
  children,
}: {
  value: Deployment;
  children: ReactNode;
}) {
  return <DeploymentContext.Provider value={value}>{children}</DeploymentContext.Provider>;
}

export function useDeployment() {
  return useContext(DeploymentContext);
}
