'use client';

import { useState } from 'react';
import type { SiteTheme } from '@cncopy/ui/theme';
import { DEFAULT_THEME } from '@cncopy/ui/theme';
import { themeToCssVars, themeDarkToCssVars } from '@cncopy/ui';

/**
 * 主题实时预览:用站点主题渲染一个微型「站点模拟页」,
 * 覆盖导航栏 / Hero / 按钮 / 卡片 / 次级文字 / 边框 / 圆角,
 * 用户在编辑器里改任何颜色都会即时反映到该预览。
 * 支持亮/暗切换,便于在编辑时直接确认暗色模式效果。
 */
export function ThemePreview({ theme, brand }: { theme: SiteTheme; brand?: string }) {
  const [mode, setMode] = useState<'light' | 'dark'>('light');

  const light = themeToCssVars(theme);
  const dark = themeDarkToCssVars(theme);
  const vars = mode === 'dark' ? { ...light, ...dark } : light;
  const radius = vars['--radius'] ?? DEFAULT_THEME.radius ?? '0.5rem';

  const style: React.CSSProperties = {
    backgroundColor: vars['--color-background'],
    color: vars['--color-foreground'],
    borderRadius: radius,
    border: `1px solid ${vars['--color-border']}`,
    overflow: 'hidden',
    fontSize: '12px',
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--color-muted-foreground)]">预览</span>
        <div className="flex rounded-md border border-[var(--color-border)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setMode('light')}
            className={`rounded px-2 py-0.5 ${mode === 'light' ? 'bg-[var(--color-foreground)] text-white' : 'text-[var(--color-muted-foreground)]'}`}
          >
            亮色
          </button>
          <button
            type="button"
            onClick={() => setMode('dark')}
            className={`rounded px-2 py-0.5 ${mode === 'dark' ? 'bg-[var(--color-foreground)] text-white' : 'text-[var(--color-muted-foreground)]'}`}
          >
            暗色
          </button>
        </div>
      </div>

      <div style={style}>
        {/* 导航栏 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 12px',
            borderBottom: `1px solid ${vars['--color-border']}`,
            backgroundColor: vars['--color-card-background'],
          }}
        >
          <span style={{ fontWeight: 700, color: vars['--color-primary'] }}>
            {brand || '站点品牌'}
          </span>
          <div style={{ display: 'flex', gap: '8px', color: vars['--color-muted-foreground'] }}>
            <span>首页</span>
            <span>下载</span>
            <span>更新日志</span>
          </div>
        </div>

        {/* Hero */}
        <div style={{ padding: '16px 12px' }}>
          <div style={{ fontWeight: 700, fontSize: '15px', marginBottom: '4px' }}>
            欢迎来到官方中文站
          </div>
          <p style={{ color: vars['--color-muted-foreground'], margin: '0 0 10px' }}>
            安全、稳定的软件下载与版本更新。
          </p>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              style={{
                backgroundColor: vars['--color-primary'],
                color: vars['--color-primary-foreground'],
                border: 'none',
                padding: '5px 12px',
                borderRadius: radius,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              立即下载
            </button>
            <button
              type="button"
              style={{
                backgroundColor: 'transparent',
                color: vars['--color-primary'],
                border: `1px solid ${vars['--color-primary']}`,
                padding: '5px 12px',
                borderRadius: radius,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              查看文档
            </button>
          </div>
        </div>

        {/* 卡片 */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', padding: '0 12px 12px' }}>
          {['官方直链', '多平台', '更新日志'].map((t) => (
            <div
              key={t}
              style={{
                backgroundColor: vars['--color-card-background'],
                border: `1px solid ${vars['--color-border']}`,
                borderRadius: radius,
                padding: '8px',
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: '3px' }}>{t}</div>
              <div style={{ color: vars['--color-muted-foreground'], fontSize: '10px' }}>
                功能特性说明文字。
              </div>
            </div>
          ))}
        </div>

        {/* 强调色块 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 12px',
            borderTop: `1px solid ${vars['--color-border']}`,
            backgroundColor: vars['--color-accent'],
            color: vars['--color-accent-foreground'],
          }}
        >
          <span>强调色 / 广告位</span>
          <span style={{ fontWeight: 700 }}>CTA</span>
        </div>
      </div>
    </div>
  );
}
