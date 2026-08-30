'use client';

import { DEFAULT_THEME } from '@cncopy/ui/theme';
import type { SiteTheme } from '@cncopy/ui/theme';
import type { HealthCheckItem, HealthCheckResponse, WizardForm } from './types';

export const STATUS_META: Record<
  HealthCheckItem['status'],
  { label: string; variant: 'success' | 'danger' | 'warning' | 'default' }
> = {
  pass: { label: '通过', variant: 'success' },
  fail: { label: '失败', variant: 'danger' },
  warn: { label: '警告', variant: 'warning' },
  skip: { label: '跳过', variant: 'default' },
};

export const OVERALL_META: Record<
  HealthCheckResponse['overall'],
  { label: string; variant: 'success' | 'danger' | 'warning' }
> = {
  healthy: { label: '健康', variant: 'success' },
  unhealthy: { label: '不健康', variant: 'danger' },
  warning: { label: '有警告', variant: 'warning' },
};

export const EMPTY_WIZARD: WizardForm = {
  project_id: '',
  domain: '',
  www_domain: '',
  download_domain: '',
  name_zh: '',
  brand_name: '',
  slug: '',
  logo_url: '',
  theme: { ...DEFAULT_THEME },
};

/**
 * 档案风统一中性色骨架(亮色):所有预设共享,品牌色只做点缀。
 * 纸白底 + 纯白卡片 + 暖灰边框 + 近黑文字,避免每套主题给中性色"染色"。
 */
const ARCHIVE_SURFACE = {
  background: '#fafaf9',
  cardBackground: '#ffffff',
  foreground: '#1c1917',
  mutedForeground: '#57534e',
  border: '#e7e5e4',
} as const;

/** 档案风统一中性色骨架(暗色):stone-950 系。 */
const ARCHIVE_DARK = {
  background: '#0c0a09',
  cardBackground: '#1c1917',
  foreground: '#f5f5f4',
  mutedForeground: '#a8a29e',
  border: '#292524',
} as const;

/** 档案风签名强调色(信号橙)。橙系主色主题改用钴蓝形成冷热对比。 */
const ACCENT_SIGNAL = '#ea580c';
const ACCENT_COBALT = '#1d4ed8';

/** 生成一套档案风预设:只注入 primary 品牌色,中性色与强调色走统一骨架。 */
function archiveTheme(primary: string, accent = ACCENT_SIGNAL): SiteTheme {
  return {
    primary,
    primaryForeground: '#ffffff',
    accent,
    accentForeground: '#ffffff',
    ...ARCHIVE_SURFACE,
    dark: { ...ARCHIVE_DARK },
  };
}

export const PRESET_THEMES: { name: string; colors: SiteTheme }[] = [
  { name: '默认蓝', colors: { ...DEFAULT_THEME, dark: { ...ARCHIVE_DARK } } },
  { name: '深海蓝', colors: archiveTheme('#1e40af') },
  { name: '天青', colors: archiveTheme('#0284c7') },
  { name: '青碧', colors: archiveTheme('#0d9488') },
  { name: '翡翠绿', colors: archiveTheme('#059669') },
  { name: '柠檬绿', colors: archiveTheme('#65a30d') },
  { name: '琥珀金', colors: archiveTheme('#d97706', ACCENT_COBALT) },
  { name: '暖橙', colors: archiveTheme('#ea580c', ACCENT_COBALT) },
  { name: '玫瑰红', colors: archiveTheme('#e11d48') },
  { name: '樱花粉', colors: archiveTheme('#db2777') },
  { name: '皇家紫', colors: archiveTheme('#7c3aed') },
  { name: '石墨黑', colors: archiveTheme('#3b82f6') },
];
