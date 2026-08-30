/**
 * seo-submit 纯逻辑：IndexNow 提交 payload 与百度 push 构造。
 *
 * 依据 V1_IMPLEMENTATION_PLAN.md §23.7：
 *   site publish / release new/update/remove → best-effort IndexNow/百度队列；
 *   失败 retry/backoff，不阻塞发布。
 */

export interface SubmitResult {
  provider: 'indexnow' | 'baidu';
  status: 'ok' | 'error' | 'pending';
  message: string;
}

/** IndexNow 单 URL 提交端点格式: https://api.indexnow.org/indexnow?url=...&key=... */
export function indexNowSubmitUrl(key: string, url: string): string {
  const params = new URLSearchParams({ url, key });
  return `https://api.indexnow.org/indexnow?${params.toString()}`;
}

/** IndexNow 批量端点: keyLocation 常用 `https://<domain>/<indexnow-key-file>.txt`。 */
export function indexNowKeyLocation(domain: string, key: string): string {
  return `https://${domain}/${key}.txt`;
}

/** 构造 IndexNow 的 host 参数(主站域名)。 */
export function indexNowHost(domain: string): string {
  const base = domain.replace(/\/+$/, '');
  return `https://${base}`;
}

/** 百度普通收录 push 端点(站点换 token 后 PUT)。 */
export function baiduPushUrl(domain: string, token: string): string {
  return `http://data.zz.baidu.com/urls?site=${encodeURIComponent(domain)}&token=${encodeURIComponent(token)}`;
}