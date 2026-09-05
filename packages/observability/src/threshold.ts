/**
 * SQLite 慢查询阈值配置：settings 表优先（前端可调），env 兜底。
 *
 * 阈值键定义于 packages/db/src/settings.ts（SETTINGS_KEYS.SQLITE_SLOW_QUERY_MS），
 * 由 web/admin 后台采样循环定期读取并热更新到内存，避免每次请求都查 settings 表。
 */
import { SETTINGS_KEYS } from '@cncopy/db';
import { Gauge } from 'prom-client';
import { registerOrReuse } from './registry';

/** settings 表键（与 SETTINGS_KEYS.SQLITE_SLOW_QUERY_MS 一致）。 */
export const SQLITE_SLOW_QUERY_MS_KEY = SETTINGS_KEYS.SQLITE_SLOW_QUERY_MS;

/** 默认慢查询阈值（毫秒）。SQLite 正常查询 <10ms，100ms 通常意味着锁竞争/缺索引。 */
export const DEFAULT_SLOW_QUERY_MS = 100;

/** 当前生效的慢查询阈值（毫秒），同时以 gauge 暴露给 Prometheus。 */
const slowQueryThresholdGauge = registerOrReuse<Gauge>(
  'cncopy_sqlite_slow_query_threshold_ms',
  () =>
    new Gauge({
      name: 'cncopy_sqlite_slow_query_threshold_ms',
      help: 'Current SQLite slow-query threshold in milliseconds.',
    }),
);

/** env 兜底阈值（无 settings 表时）。 */
function envSlowQueryMs(): number {
  const raw = process.env.SQLITE_SLOW_QUERY_MS;
  if (!raw) return DEFAULT_SLOW_QUERY_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_SLOW_QUERY_MS;
}

/** 当前生效的慢查询阈值（内存缓存，由采样循环热更新）。 */
let currentSlowQueryMs: number;

// 模块加载时用 env/默认值初始化，并写入 gauge（确保首次抓取前就有值）。
applyThreshold(envSlowQueryMs());

/** 读取慢查询阈值。 */
export function slowQueryThresholdMs(): number {
  return currentSlowQueryMs;
}

/** 更新阈值并同步写入 gauge（供 Prometheus 抓取阈值漂移）。 */
function applyThreshold(ms: number): void {
  currentSlowQueryMs = ms;
  slowQueryThresholdGauge.set(ms);
}

/**
 * 从 settings 表读取并更新慢查询阈值。供 web/admin 后台采样循环调用。
 * 无 settings 表或读取失败时保持 env/默认值，绝不影响业务。
 */
export async function refreshSlowQueryThreshold(
  readSetting: (key: string) => Promise<string | null>,
): Promise<void> {
  try {
    const raw = await readSetting(SQLITE_SLOW_QUERY_MS_KEY);
    if (raw === null || raw.trim() === '') {
      applyThreshold(envSlowQueryMs());
      return;
    }
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) {
      applyThreshold(n);
    }
  } catch {
    // best-effort：阈值读取失败不影响业务。
  }
}

/** 测试/诊断用：直接覆盖阈值。 */
export function setSlowQueryThresholdForTest(ms: number): void {
  applyThreshold(ms);
}
