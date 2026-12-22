export interface Deployment {
  label: string;
  webOrigin: string | null;
}

export function deployment(hostname: string, environment?: string, origin?: string): Deployment {
  const labels = new Map([
    ['local', '本地'],
    ['test', '测试'],
    ['staging', '预发'],
    ['production', '生产'],
  ]);
  const name = hostname.toLowerCase();
  const label =
    labels.get(environment?.trim().toLowerCase() ?? '') ??
    (['localhost', '127.0.0.1', '[::1]', '::1'].includes(name)
      ? '本地'
      : /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(name)
        ? '内网'
        : name.endsWith('.local') || name.endsWith('.test') || name.includes('staging')
          ? '预发'
          : '生产');
  if (origin) {
    try {
      const url = new URL(origin);
      if (
        ['https:', 'http:'].includes(url.protocol) &&
        url.pathname === '/' &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search
      ) {
        return { label, webOrigin: url.origin };
      }
    } catch {
      // 非法地址不参与站点跳转。
    }
  }
  return { label, webOrigin: null };
}

// 同一后台可能管理多个独立站点，仅覆盖匹配域名的访问入口。
export function siteOrigin(domain: string, webOrigin: string | null) {
  if (webOrigin && new URL(webOrigin).hostname === domain.toLowerCase()) return webOrigin;
  return 'https://' + domain;
}

export function previewOrigin(webOrigin: string | null) {
  return (
    webOrigin ??
    window.location.protocol +
      '//' +
      window.location.hostname +
      ':' +
      (process.env.NEXT_PUBLIC_WEB_PORT || '3456')
  );
}
