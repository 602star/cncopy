'use client';

import { createContext, useContext } from 'react';
import type { Deployment } from '@/lib/deployment';

export const DeploymentContext = createContext<Deployment>({ label: '未配置', webOrigin: null });
export function useDeployment() {
  return useContext(DeploymentContext);
}
