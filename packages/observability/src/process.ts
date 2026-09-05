/**
 * 进程级默认指标（CPU / 内存 / 事件循环延迟 / GC / 句柄数等）。
 *
 * 通过 prom-client 的 `collectDefaultMetrics` 挂到进程 registry 上，
 * 一次装配即可获得 20+ 个标准 Node 指标。这补齐了观测面上最大的空白：
 * better-sqlite3 是同步单连接，慢查询会直接阻塞事件循环，
 * `nodejs_eventloop_lag_seconds` 正是这一受害的直接信号。
 *
 * 只在首次调用时启用（幂等），避免 Next.js 热重载下重复注册。
 */
import { collectDefaultMetrics } from 'prom-client';
import { getRegistry } from './registry';

const g = globalThis as unknown as {
  __cncopyDefaultMetricsStarted?: boolean;
};

let started = false;

/** 幂等启用进程默认指标。返回是否本次真正启动（false=已启动过）。 */
export function enableDefaultMetrics(): boolean {
  if (started || g.__cncopyDefaultMetricsStarted) return false;
  started = true;
  g.__cncopyDefaultMetricsStarted = true;
  collectDefaultMetrics({ register: getRegistry() });
  return true;
}
