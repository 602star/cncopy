/**
 * Prometheus 文本格式输出（/api/metrics 用）。
 */
import { getRegistry } from './registry';

/**
 * 将当前 registry 序列化为 Prometheus text/plain。
 * prom-client v15 的 metrics() 返回 Promise。
 */
export function metricsText(): Promise<string> {
  return getRegistry().metrics();
}
