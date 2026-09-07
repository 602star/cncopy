/**
 * 站内搜索结果的进程内 TTL 缓存。
 *
 * 键 = `siteId:normalizedQuery`，TTL 60s，有界 Map + 摊销式清扫 + LRU 淘汰，
 * 与 lib/rate-limit.ts 同一套 globalThis 防热重载模式。仅缓存站内搜索 JSON 结果，
 * 不落任何敏感数据；Release 结果随同步变化，60s TTL 可接受（用户连续搜索命中率高）。
 */

const TTL_MS = 60_000;
const MAX_ENTRIES = 2_000;
const SWEEP_INTERVAL = 1_000; // 每 1000 次调用摊销清扫一次

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

const g = globalThis as unknown as {
  __cncopySearchCache?: Map<string, CacheEntry>;
  __cncopySearchCacheCalls?: number;
};

function store(): Map<string, CacheEntry> {
  if (!g.__cncopySearchCache) g.__cncopySearchCache = new Map();
  return g.__cncopySearchCache;
}

function sweep(map: Map<string, CacheEntry>, now: number): void {
  for (const [key, entry] of map) {
    if (entry.expiresAt <= now) map.delete(key);
  }
}

export function getSearchCache<T>(key: string, now = Date.now()): T | undefined {
  const map = store();
  const calls = (g.__cncopySearchCacheCalls ?? 0) + 1;
  g.__cncopySearchCacheCalls = calls;
  if (calls % SWEEP_INTERVAL === 0) sweep(map, now);

  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    map.delete(key);
    return undefined;
  }
  // 命中后移到末尾（Map 按插入序，等价 LRU 刷新）。
  map.delete(key);
  map.set(key, entry);
  return entry.value as T;
}

export function setSearchCache<T>(key: string, value: T, now = Date.now()): void {
  const map = store();
  map.set(key, { value, expiresAt: now + TTL_MS });
  if (map.size > MAX_ENTRIES) {
    sweep(map, now);
    while (map.size > MAX_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
}

/** 当前缓存条目数（供可观测性 gauge 上报）。 */
export function searchCacheEntryCount(): number {
  return store().size;
}
