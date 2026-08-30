/** 品牌主题色定义。每站通过 sites.theme_json 配置，CSS 变量注入 <html>。 */

/** 暗色模式下的表面色(可选)。未提供时回退到 DEFAULT_DARK_THEME。 */
export interface SiteThemeDark {
  background?: string;
  cardBackground?: string;
  foreground?: string;
  mutedForeground?: string;
  border?: string;
}

export interface SiteTheme {
  /** 主色 (例: #2563eb) */
  primary: string;
  /** 主色上文字 (例: #ffffff) */
  primaryForeground: string;
  /** 强调色 (例: #f59e0b) */
  accent?: string;
  /** 强调色上文字 */
  accentForeground?: string;
  /** 页面背景 */
  background?: string;
  /** 卡片背景 */
  cardBackground?: string;
  /** 文字主色 */
  foreground?: string;
  /** 次级文字 */
  mutedForeground?: string;
  /** 边框色 */
  border?: string;
  /** 圆角 (例: 0.5rem) */
  radius?: string;
  /** 暗色表面色(可选):让暗色模式跟随品牌,而非全局统一。 */
  dark?: SiteThemeDark;
}

/** 默认主题 (瑞士档案风:暖灰 stone + 钴蓝 + 信号橙) */
export const DEFAULT_THEME: SiteTheme = {
  primary: '#1d4ed8',
  primaryForeground: '#ffffff',
  accent: '#ea580c',
  accentForeground: '#ffffff',
  background: '#fafaf9',
  cardBackground: '#ffffff',
  foreground: '#1c1917',
  mutedForeground: '#57534e',
  border: '#e7e5e4',
  radius: '0.375rem',
};

/**
 * 默认暗色表面色(与 globals.css 的 [data-theme='dark'] 回退保持一致)。
 * 当某套主题未配置 dark 时,回退到这一套中性暗色。
 */
export const DEFAULT_DARK_THEME: Required<SiteThemeDark> = {
  background: '#0c0a09',
  cardBackground: '#1c1917',
  foreground: '#f5f5f4',
  mutedForeground: '#a8a29e',
  border: '#292524',
};

/** 将 SiteTheme 转为 CSS 自定义属性字符串(亮色表面)。 */
export function themeToCssVars(theme: SiteTheme): Record<string, string> {
  return {
    '--color-primary': theme.primary,
    '--color-primary-foreground': theme.primaryForeground,
    '--color-accent': theme.accent ?? DEFAULT_THEME.accent!,
    '--color-accent-foreground': theme.accentForeground ?? DEFAULT_THEME.accentForeground!,
    '--color-background': theme.background ?? DEFAULT_THEME.background!,
    '--color-card-background': theme.cardBackground ?? DEFAULT_THEME.cardBackground!,
    '--color-foreground': theme.foreground ?? DEFAULT_THEME.foreground!,
    '--color-muted-foreground': theme.mutedForeground ?? DEFAULT_THEME.mutedForeground!,
    '--color-border': theme.border ?? DEFAULT_THEME.border!,
    '--radius': theme.radius ?? DEFAULT_THEME.radius!,
  };
}

/** 将 SiteTheme 的暗色表面色转为 CSS 变量(品牌色沿用亮色值)。 */
export function themeDarkToCssVars(theme: SiteTheme): Record<string, string> {
  const d = theme.dark;
  return {
    '--color-background': d?.background ?? DEFAULT_DARK_THEME.background,
    '--color-card-background': d?.cardBackground ?? DEFAULT_DARK_THEME.cardBackground,
    '--color-foreground': d?.foreground ?? DEFAULT_DARK_THEME.foreground,
    '--color-muted-foreground': d?.mutedForeground ?? DEFAULT_DARK_THEME.mutedForeground,
    '--color-border': d?.border ?? DEFAULT_DARK_THEME.border,
  };
}

/** 从 DB 的 theme_json 解析出 SiteTheme */
export function parseTheme(raw: unknown): SiteTheme {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_THEME };
  const t = raw as Record<string, unknown>;
  const darkRaw = t.dark;
  const dark: SiteThemeDark | undefined =
    darkRaw && typeof darkRaw === 'object'
      ? (darkRaw as Record<string, unknown>)
      : undefined;

  return {
    primary: String(t.primary ?? DEFAULT_THEME.primary),
    primaryForeground: String(t.primaryForeground ?? DEFAULT_THEME.primaryForeground),
    accent: t.accent ? String(t.accent) : undefined,
    accentForeground: t.accentForeground ? String(t.accentForeground) : undefined,
    background: t.background ? String(t.background) : undefined,
    cardBackground: t.cardBackground ? String(t.cardBackground) : undefined,
    foreground: t.foreground ? String(t.foreground) : undefined,
    mutedForeground: t.mutedForeground ? String(t.mutedForeground) : undefined,
    border: t.border ? String(t.border) : undefined,
    radius: t.radius ? String(t.radius) : undefined,
    dark: dark
      ? {
          background: dark.background ? String(dark.background) : undefined,
          cardBackground: dark.cardBackground ? String(dark.cardBackground) : undefined,
          foreground: dark.foreground ? String(dark.foreground) : undefined,
          mutedForeground: dark.mutedForeground ? String(dark.mutedForeground) : undefined,
          border: dark.border ? String(dark.border) : undefined,
        }
      : undefined,
  };
}
