import type { readStats } from './stats';

export const metrics = [
  ['fullTransfers', '整文件传输'],
  ['total', '直链请求'],
  ['successRate', '请求成功率'],
  ['redirects', '外部跳转'],
  ['redeems', '兑换成功'],
  ['bytesSent', '发送流量'],
] as const;
export type Metric = (typeof metrics)[number][0];

export function rankSites(rows: ReturnType<typeof readStats>['siteRanking'], metric: Metric) {
  return [...rows].sort(
    (a, b) => (b[metric] ?? -1) - (a[metric] ?? -1) || b.total - a.total || a.siteId - b.siteId,
  );
}
