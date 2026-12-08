'use client';

import { useEffect } from 'react';

/**
 * 后台根布局级错误边界（客户端），避免未捕获渲染异常白屏。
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
          background: '#f8fafc',
          color: '#0f172a',
          fontFamily:
            "-apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif",
        }}
      >
        <div style={{ fontSize: '0.75rem', fontWeight: 600, letterSpacing: '0.15em', textTransform: 'uppercase', color: '#dc2626' }}>
          Admin Error
        </div>
        <h1 style={{ fontSize: '2rem', fontWeight: 700, margin: '0.75rem 0 0' }}>后台页面发生异常</h1>
        <p style={{ margin: '0.75rem 0 0', color: '#475569', maxWidth: '28rem' }}>
          请点击下方按钮重试；若问题持续，请查看后台运行日志或服务控制台。
        </p>
        <div style={{ marginTop: '1.5rem', display: 'flex', gap: '0.75rem' }}>
          <button
            type="button"
            onClick={reset}
            style={{
              background: '#0f172a',
              color: '#ffffff',
              border: 'none',
              padding: '0.625rem 1.25rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              cursor: 'pointer',
              borderRadius: '0.375rem',
            }}
          >
            重试
          </button>
          <a
            href="/"
            style={{
              border: '1px solid #cbd5e1',
              color: '#0f172a',
              padding: '0.625rem 1.25rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              textDecoration: 'none',
              borderRadius: '0.375rem',
            }}
          >
            返回控制台
          </a>
        </div>
      </body>
    </html>
  );
}
