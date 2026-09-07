'use client';

import { useEffect } from 'react';
import { reportClientError } from '@/lib/report-error';

/**
 * 根布局级错误边界（客户端）。
 * 根布局出错时连 CSS 变量注入都可能失效，故使用内联样式兜底，视觉仍对齐期刊风。
 * 异常同时上报到 Sentry（未配置 DSN 时静默跳过）。
 */
export default function GlobalError({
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
    <html lang="zh-CN">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 1rem',
          textAlign: 'center',
          background: '#f7f4ec',
          color: '#1c1812',
          fontFamily:
            "-apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', system-ui, sans-serif",
        }}
      >
        <div style={{ fontSize: '0.75rem', fontWeight: 600, letterSpacing: '0.25em', textTransform: 'uppercase', color: '#ea580c' }}>
          Error · Something Went Wrong
        </div>
        <h1 style={{ fontSize: '4rem', fontWeight: 700, margin: '1rem 0 0', letterSpacing: '-0.02em' }}>
          出错了
        </h1>
        <p style={{ margin: '1rem 0 0', color: '#6d6658' }}>页面加载出现异常，请重试。</p>
        <div style={{ marginTop: '2rem', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'center' }}>
          <button
            onClick={reset}
            style={{
              background: '#1d4ed8',
              color: '#ffffff',
              border: 'none',
              padding: '0.75rem 1.5rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              cursor: 'pointer',
              borderRadius: '0.25rem',
            }}
          >
            重试
          </button>
          <a
            href="/"
            style={{
              border: '2px solid #1c1812',
              color: '#1c1812',
              padding: '0.75rem 1.5rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              textDecoration: 'none',
              borderRadius: '0.25rem',
            }}
          >
            返回首页
          </a>
        </div>
      </body>
    </html>
  );
}
