import { describe, expect, it } from 'vitest';
import { formatBytes, formatDate } from './format';

describe('formatBytes', () => {
  it('非有限数或负数返回空串', () => {
    expect(formatBytes(Number.NaN)).toBe('');
    expect(formatBytes(-1)).toBe('');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('');
  });

  it('小于 1024 时按 B 输出且不带小数', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('按 1024 逐级换算单位', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 ** 2)).toBe('1.0 MB');
    expect(formatBytes(1024 ** 3)).toBe('1.0 GB');
    expect(formatBytes(1024 ** 4)).toBe('1.0 TB');
  });

  it('TB 已是最大单位，超出后继续以 TB 计', () => {
    expect(formatBytes(1024 ** 5)).toBe('1024 TB');
  });

  it('值 >= 10 不保留小数，否则保留一位', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(10 * 1024)).toBe('10 KB');
    expect(formatBytes(9 * 1024)).toBe('9.0 KB');
  });
});

describe('formatDate', () => {
  it('null 返回空串', () => {
    expect(formatDate(null)).toBe('');
  });

  it('按上海时区输出 YYYY-MM-DD', () => {
    expect(formatDate(new Date('2026-09-18T20:48:00+08:00'))).toBe('2026-09-18');
  });

  it('UTC 深夜会跨到次日，体现固定 UTC+8 的意图', () => {
    // 16:30Z 在上海已是次日 00:30；若按服务器 UTC 输出会得到 09-18。
    expect(formatDate(new Date('2026-09-18T16:30:00Z'))).toBe('2026-09-19');
  });
});
