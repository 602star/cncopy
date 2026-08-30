import type { ResolvedSite } from '@cncopy/site-config';

/**
 * 站点级分析配置(依据 §24.1):从 sites.analytics_json 读取 Umami website id。
 * 未配置则不注入脚本;script 以 defer 加载,不阻塞渲染。
 */

export interface UmamiConfig {
  websiteId: string;
  scriptUrl: string;
}

export function umamiConfigFor(site: ResolvedSite): UmamiConfig | null {
  const analytics = site.analytics ?? {};
  const websiteId = typeof analytics.umami_website_id === 'string' ? analytics.umami_website_id : '';
  if (!websiteId) return null;
  const scriptUrl =
    typeof analytics.umami_script_url === 'string' && analytics.umami_script_url.length > 0
      ? analytics.umami_script_url
      : 'https://cloud.umami.is/script.js';
  return { websiteId, scriptUrl };
}
