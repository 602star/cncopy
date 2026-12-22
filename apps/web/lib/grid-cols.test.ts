import { describe, expect, it } from 'vitest';
import { adaptiveGridCols, adaptiveSponsorCols } from './grid-cols';

describe('adaptiveGridCols', () => {
  it('按数量自适应 1–4 列，6/9 条目使用 3 列、4/8/12 条目使用 4 列', () => {
    expect(adaptiveGridCols(1, 4)).toBe('grid-cols-1');
    expect(adaptiveGridCols(2, 4)).toBe('sm:grid-cols-2');
    expect(adaptiveGridCols(3, 4)).toBe('sm:grid-cols-2 lg:grid-cols-3');
    expect(adaptiveGridCols(4, 4)).toBe('sm:grid-cols-2 lg:grid-cols-4');
    expect(adaptiveGridCols(5, 4)).toBe('sm:grid-cols-2 lg:grid-cols-3');
    expect(adaptiveGridCols(6, 4)).toBe('sm:grid-cols-2 lg:grid-cols-3');
    expect(adaptiveGridCols(7, 4)).toBe('sm:grid-cols-2 lg:grid-cols-4');
    expect(adaptiveGridCols(8, 4)).toBe('sm:grid-cols-2 lg:grid-cols-4');
    expect(adaptiveGridCols(9, 4)).toBe('sm:grid-cols-2 lg:grid-cols-3');
  });

  it('支持限制最大列数为 2 或 3', () => {
    expect(adaptiveGridCols(1, 2)).toBe('grid-cols-1');
    expect(adaptiveGridCols(3, 2)).toBe('sm:grid-cols-2');
    expect(adaptiveGridCols(2, 3)).toBe('sm:grid-cols-2');
    expect(adaptiveGridCols(4, 3)).toBe('sm:grid-cols-2 lg:grid-cols-3');
  });

  it('合作伙伴墙列数按数量自适应', () => {
    expect(adaptiveSponsorCols(1)).toBe('grid-cols-1');
    expect(adaptiveSponsorCols(2)).toBe('grid-cols-2');
    expect(adaptiveSponsorCols(3)).toBe('grid-cols-2 sm:grid-cols-3');
    expect(adaptiveSponsorCols(4)).toBe('grid-cols-2 sm:grid-cols-4');
    expect(adaptiveSponsorCols(6)).toBe('grid-cols-2 sm:grid-cols-3');
  });
});
