'use client';

import { useEffect } from 'react';
import { reportClientError } from '@/lib/report-error';

/**
 * 页面级错误边界（客户端）。
 * 复用 not-found.tsx 的期刊式视觉与 btn-hard 按钮，运行时异常不再落到默认英文错误页。
 * 异常同时上报到 Sentry（未配置 DSN 时静默跳过）。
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
    reportClientError(error);
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <span className="font-data mb-4 text-xs font-semibold uppercase tracking-[0.25em] text-[var(--color-accent)]">
        Error · Something Went Wrong
      </span>
      <h1 className="font-display text-7xl font-bold tracking-tight text-[var(--color-foreground)]">
        出错了
      </h1>
      <p className="mt-4 text-[var(--color-muted-foreground)]">页面加载出现异常，请重试。</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button
          onClick={reset}
          className="btn-hard inline-flex bg-[var(--color-primary)] px-6 py-3 text-sm font-semibold text-[var(--color-primary-foreground)] no-underline"
        >
          重试
        </button>
        <a
          href="/"
          className="inline-flex border-2 border-[var(--color-foreground)] px-6 py-3 text-sm font-semibold text-[var(--color-foreground)] no-underline"
        >
          返回首页
        </a>
      </div>
    </div>
  );
}
