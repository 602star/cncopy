import { beforeEach, describe, expect, it } from 'vitest';
import { getSearchCache, setSearchCache, searchCacheEntryCount } from './search-cache';

const g = globalThis as unknown as {
  __cncopySearchCache?: Map<string, { value: unknown; expiresAt: number }>;
  __cncopySearchCacheCalls?: number;
};

beforeEach(() => {
  g.__cncopySearchCache = new Map();
  g.__cncopySearchCacheCalls = 0;
});

describe('search-cache', () => {
  it('set 后同一 TTL 窗口内可命中', () => {
    const now = 1_000_000;
    setSearchCache('site:q', { query: 'q', results: [] }, now);
    expect(getSearchCache('site:q', now)).toEqual({ query: 'q', results: [] });
  });

  it('过期后返回 undefined 并清除', () => {
    const now = 1_000_000;
    setSearchCache('site:q', { query: 'q', results: [] }, now);
    expect(getSearchCache('site:q', now + 60_001)).toBeUndefined();
    expect(searchCacheEntryCount()).toBe(0);
  });

  it('键区分站点（tenant 隔离）', () => {
    const now = 1_000_000;
    setSearchCache('1:foo', { query: 'foo', results: [{ type: 'faq' as const, title: 'a', snippet: '', href: '/faq' }] }, now);
    expect(getSearchCache('2:foo', now)).toBeUndefined();
  });

  it('超出上限时淘汰最旧条目', () => {
    const now = 1_000_000;
    // MAX_ENTRIES = 2000，塞满后插入第 2001 个应触发淘汰。
    for (let i = 0; i < 2000; i += 1) {
      setSearchCache(`k${i}`, { query: String(i), results: [] }, now);
    }
    setSearchCache('newest', { query: 'x', results: [] }, now);
    expect(searchCacheEntryCount()).toBeLessThanOrEqual(2000);
    // 最旧的 k0 应已被淘汰。
    expect(getSearchCache('k0', now)).toBeUndefined();
  });
});
