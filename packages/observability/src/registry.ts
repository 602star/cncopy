/**
 * prom-client registry 单例（globalThis 防 Next.js 热重载重复注册）。
 *
 * 指标命名统一前缀 `cncopy_`，counter 用 `_total`，时长用 `_seconds`，
 * 量值单位入名。注册失败（如重复）时静默回退到 `register.getSingleMetric`，
 * 绝不在热路径抛错。
 */
import { Registry, type Metric } from 'prom-client';

const g = globalThis as unknown as {
  __cncopyMetricsRegistry?: Registry;
};

/** 进程级唯一 registry。 */
export function getRegistry(): Registry {
  if (!g.__cncopyMetricsRegistry) {
    g.__cncopyMetricsRegistry = new Registry();
  }
  return g.__cncopyMetricsRegistry;
}

/**
 * 安全注册：若同名指标已存在则返回已注册实例，否则新建。
 * 这是 next dev 热重载下 registry 被复用、指标对象被重复注册时的兜底。
 */
export function registerOrReuse<T extends Metric>(name: string, create: () => T): T {
  const registry = getRegistry();
  const existing = registry.getSingleMetric(name) as T | undefined;
  if (existing) return existing;
  const metric = create();
  registry.registerMetric(metric);
  return metric;
}
