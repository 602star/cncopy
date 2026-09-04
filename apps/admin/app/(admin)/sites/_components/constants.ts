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
 * 期刊风统一中性色骨架(亮色):所有预设共享,品牌色只做点缀。
 * 奶油纸底 + 暖白卡片 + 卡其细边框 + 墨色文字,避免每套主题给中性色"染色"。
 */
const JOURNAL_SURFACE = {
  background: '#f7f4ec',
  cardBackground: '#fffdf8',
  foreground: '#1c1812',
  mutedForeground: '#6d6658',
  border: '#e5ddcd',
} as const;

/** 期刊风统一中性色骨架(暗色):浓缩咖啡色系。 */
const JOURNAL_DARK = {
  background: '#171411',
  cardBackground: '#211d19',
  foreground: '#ede8dd',
  mutedForeground: '#a59d8f',
  border: '#35302a',
} as const;

/** 期刊风签名强调色(信号橙)。橙系主色主题改用钴蓝形成冷热对比。 */
const ACCENT_SIGNAL = '#ea580c';
const ACCENT_COBALT = '#1d4ed8';

/** 生成一套期刊风预设:只注入 primary 品牌色,中性色与强调色走统一骨架。 */
function journalTheme(primary: string, accent = ACCENT_SIGNAL): SiteTheme {
  return {
    primary,
    primaryForeground: '#ffffff',
    accent,
    accentForeground: '#ffffff',
    ...JOURNAL_SURFACE,
    dark: { ...JOURNAL_DARK },
  };
}

export const PRESET_THEMES: { name: string; colors: SiteTheme }[] = [
  { name: '默认蓝', colors: { ...DEFAULT_THEME, dark: { ...JOURNAL_DARK } } },
  { name: '深海蓝', colors: journalTheme('#1e40af') },
  { name: '天青', colors: journalTheme('#0284c7') },
  { name: '青碧', colors: journalTheme('#0d9488') },
  { name: '翡翠绿', colors: journalTheme('#059669') },
  { name: '柠檬绿', colors: journalTheme('#65a30d') },
  { name: '琥珀金', colors: journalTheme('#d97706', ACCENT_COBALT) },
  { name: '暖橙', colors: journalTheme('#ea580c', ACCENT_COBALT) },
  { name: '玫瑰红', colors: journalTheme('#e11d48') },
  { name: '樱花粉', colors: journalTheme('#db2777') },
  { name: '皇家紫', colors: journalTheme('#7c3aed') },
  { name: '石墨黑', colors: journalTheme('#3b82f6') },
];
