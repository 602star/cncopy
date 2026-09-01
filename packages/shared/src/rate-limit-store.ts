import {
  allowFixedWindow,
  expireRateLimitKeys,
  type FixedWindowDecision,
  type FixedWindowState,
} from './rate-limit';

/**
 * 限流存储抽象:纯计数逻辑在 ./rate-limit,这里提供可注入的存储层。
 *
 * 单节点用 MemoryRateLimitStore;多实例部署时注入共享实现(如 Redis),
 * 调用方无需感知存储差异,只依赖 RateLimitStore 接口。
 */
export interface RateLimitStore {
  /** 原子自增一次并返回是否放行;实现需自行处理并发与过期键清理。 */
  hit(key: string, limit: number, windowMs: number, now?: number): FixedWindowDecision;
  /** 清空单个或全部计数(测试/管理用)。 */
  reset(key?: string): void;
}

const RATE_LIMIT_MAX_KEYS = 10_000;
const SWEEP_INTERVAL = 1_000; // 每 1000 次调用摊销清扫一次

/**
 * 有界进程内限流存储:摊销式清扫过期键 + 超上限淘汰最旧(JS Map 按插入序),
 * 避免长期运行内存泄漏。仅供单进程部署使用。
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private map = new Map<string, FixedWindowState>();
  private calls = 0;

  /** 当前键数(测试/诊断用)。 */
  get size(): number {
    return this.map.size;
  }

  hit(key: string, limit: number, windowMs: number, now = Date.now()): FixedWindowDecision {
    // 摊销式清扫:每 SWEEP_INTERVAL 次调用清理一次已过期键。
    if (++this.calls % SWEEP_INTERVAL === 0) {
      expireRateLimitKeys(this.map, now, windowMs);
    }

    const decision = allowFixedWindow(this.map.get(key), now, limit, windowMs);
    this.map.set(key, decision.state);

    // 有界:超上限先清扫过期,仍超限则淘汰最旧。
    if (this.map.size > RATE_LIMIT_MAX_KEYS) {
      expireRateLimitKeys(this.map, now, windowMs);
      while (this.map.size > RATE_LIMIT_MAX_KEYS) {
        const oldest = this.map.keys().next().value;
        if (oldest === undefined) break;
        this.map.delete(oldest);
      }
    }

    return decision;
  }

  reset(key?: string): void {
    if (key) this.map.delete(key);
    else this.map.clear();
  }
}
