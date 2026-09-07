'use client';

import { useEffect } from 'react';
import { Button } from '@cncopy/ui';

/**
 * 后台根级错误边界（客户端），档案风。
 * 覆盖根布局 / 鉴权流程抛错等 (admin)/error.tsx 抓不到的场景。
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <span className="font-data text-xs font-semibold uppercase tracking-[0.25em] text-[var(--color-accent)]">
        Error
      </span>
      <h1 className="mt-3 text-5xl font-bold text-[var(--color-foreground)]">出错了</h1>
      <p className="mt-3 text-sm text-[var(--color-muted-foreground)]">页面加载异常，请重试。</p>
      <div className="mt-6 flex gap-3">
        <Button onClick={reset}>重试</Button>
        <Button variant="secondary" onClick={() => (window.location.href = '/')}>
          返回首页
        </Button>
      </div>
    </div>
  );
}
