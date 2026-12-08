'use client';

import { useEffect, useState } from 'react';
import { SunIcon, MoonIcon, MonitorIcon } from './icons';

type ThemeMode = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'cncopy-theme';

/** 读取用户偏好；无偏好时跟随系统。 */
function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    // ignore
  }
  return 'system';
}

function resolveMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }
  return mode;
}

function applyTheme(resolved: 'light' | 'dark'): void {
  document.documentElement.setAttribute('data-theme', resolved);
}

const NEXT: Record<ThemeMode, ThemeMode> = {
  light: 'dark',
  dark: 'system',
  system: 'light',
};

const ICONS: Record<ThemeMode, (p: { className?: string }) => React.ReactElement> = {
  light: (p) => <SunIcon {...p} />,
  dark: (p) => <MoonIcon {...p} />,
  system: (p) => <MonitorIcon {...p} />,
};

const LABELS: Record<ThemeMode, string> = {
  light: '亮色',
  dark: '暗色',
  system: '跟随系统',
};

/**
 * 前台用户端主题切换(亮 / 暗 / 跟随系统)。
 * 仅覆盖中性表面色(背景/卡片/文字/边框),不影响站点品牌主色与强调色。
 */
export default function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>('system');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = readStoredMode();
    setMode(stored);
    setHydrated(true);
    applyTheme(resolveMode(stored));
  }, []);

  // 跟随系统时,监听系统偏好变化。
  useEffect(() => {
    if (!hydrated || mode !== 'system') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyTheme(mql.matches ? 'dark' : 'light');
    handler();
    mql.addEventListener?.('change', handler);
    return () => mql.removeEventListener?.('change', handler);
  }, [hydrated, mode]);

  const handleToggle = () => {
    const next = NEXT[mode];
    setMode(next);
    applyTheme(resolveMode(next));
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      title={`主题：${LABELS[mode]}`}
      aria-label={`切换主题（当前 ${LABELS[mode]}）`}
      className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-card-background)] hover:text-[var(--color-foreground)]"
    >
      {ICONS[mode]({ className: 'h-4 w-4' })}
    </button>
  );
}
