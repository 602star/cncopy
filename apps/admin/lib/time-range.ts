/**
 * 审计 / 日志页共用的时间范围快捷选项与参数换算。
 */

export type RangeKey = 'today' | '24h' | '7d' | '30d' | 'all';

export interface RangeOption {
  key: RangeKey;
  label: string;
}

export const RANGE_OPTIONS: RangeOption[] = [
  { key: 'today', label: '今天' },
  { key: '24h', label: '24 小时' },
  { key: '7d', label: '7 天' },
  { key: '30d', label: '30 天' },
  { key: 'all', label: '全部' },
];

/** 把快捷范围换算成 API 的 from/to（ISO 字符串，本地时区）。 */
export function rangeToParams(range: RangeKey): { from?: string; to?: string } {
  const now = new Date();
  switch (range) {
    case 'today': {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      return { from: start.toISOString() };
    }
    case '24h':
      return { from: new Date(now.getTime() - 24 * 3600_000).toISOString() };
    case '7d':
      return { from: new Date(now.getTime() - 7 * 86400_000).toISOString() };
    case '30d':
      return { from: new Date(now.getTime() - 30 * 86400_000).toISOString() };
    case 'all':
      return {};
  }
}
