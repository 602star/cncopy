const DAY = 86_400_000;
const SHANGHAI_OFFSET = 8 * 3_600_000;
export interface StatsRange {
  from: Date | null;
  to: Date;
  siteId: number | null;
  range: string;
  timezone: 'Asia/Shanghai';
}
export class StatsRangeError extends Error {}
function boundary(raw: string, end: boolean): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const value = Date.parse(`${raw}T00:00:00+08:00`);
    if (
      !Number.isFinite(value) ||
      new Date(value + SHANGHAI_OFFSET).toISOString().slice(0, 10) !== raw
    )
      throw new StatsRangeError('日期不合法');
    return value + (end ? DAY : 0);
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(raw))
    throw new StatsRangeError('时间必须包含明确时区');
  boundary(raw.slice(0, 10), false);
  const value = Date.parse(raw);
  if (!Number.isFinite(value)) throw new StatsRangeError('时间不合法');
  return value;
}
/** 日期按上海自然日；to 为排他上界，传日期时包含该日。所有查询共享同一窗口。 */
export function parseStatsRange(params: URLSearchParams, now = new Date()): StatsRange {
  const range = params.get('range') ?? '7d';
  const site = params.get('site_id');
  if (site && (!/^[1-9]\d*$/.test(site) || !Number.isSafeInteger(Number(site))))
    throw new StatsRangeError('站点编号不合法');
  const midnight = Math.floor((now.getTime() + SHANGHAI_OFFSET) / DAY) * DAY - SHANGHAI_OFFSET;
  let from: number | null;
  let to = now.getTime();
  if (range === 'today') from = midnight;
  else if (range === '7d') from = midnight - 6 * DAY;
  else if (range === '30d') from = midnight - 29 * DAY;
  else if (range === 'all') from = null;
  else if (range === 'custom') {
    const start = params.get('from'),
      end = params.get('to');
    if (!start || !end) throw new StatsRangeError('请选择开始和结束日期');
    from = boundary(start, false);
    to = boundary(end, true);
    if (from >= to) throw new StatsRangeError('结束时间必须晚于开始时间');
  } else throw new StatsRangeError('统计范围不合法');
  // 截止当前已观察到的时刻，不使用未来数据计算领取后的未下载比例。
  to = Math.min(to, now.getTime());
  if (from !== null && from >= to) throw new StatsRangeError('所选范围还没有可统计的时间');
  return {
    from: from === null ? null : new Date(Math.ceil(from / 1000) * 1000),
    to: new Date(Math.ceil(to / 1000) * 1000),
    siteId: site ? Number(site) : null,
    range,
    timezone: 'Asia/Shanghai',
  };
}
