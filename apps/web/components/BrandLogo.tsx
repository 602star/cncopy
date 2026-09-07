'use client';

import { useState, type ReactNode } from 'react';

/**
 * 品牌 Logo 图片，带优雅回退：
 * - src 为空或加载失败时，渲染 fallback（通常是首字母方块）。
 * - 用普通 <img> 而非 next/image，避免每个用户自定义 Logo 域名都要配 remotePatterns。
 */
export function BrandLogo({
  src,
  alt,
  fallback,
  className = '',
  priority = false,
}: {
  src: string | null | undefined;
  alt: string;
  fallback: ReactNode;
  className?: string;
  /** 首屏（报头）logo 传 true：提升 LCP 加载优先级。 */
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) return <>{fallback}</>;

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      fetchPriority={priority ? 'high' : undefined}
      decoding={priority ? 'sync' : 'async'}
      onError={() => setFailed(true)}
    />
  );
}
