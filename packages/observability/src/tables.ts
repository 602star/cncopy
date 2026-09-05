/**
 * 大表行数后台采样。
 *
 * 对 download_events / download_sessions / audit_logs / system_logs / gateway_metrics
 * 等大表做 COUNT(*) 采样。**绝不**在 /api/metrics 的抓取路径同步执行——大表 COUNT
 * 本身可能很慢，会拖慢 scrape；由后台定时循环调用后写 gauge。
 */
import type Database from 'better-sqlite3';
import { Gauge } from 'prom-client';
import { createLogger } from '@cncopy/shared';
import { registerOrReuse } from './registry';
import { rawPrepare } from './sqlite';

const logger = createLogger('observability');

const tableRows = registerOrReuse<Gauge>(
  'cncopy_sqlite_table_rows',
  () =>
    new Gauge({
      name: 'cncopy_sqlite_table_rows',
      help: 'Approximate row count of key tables (sampled in background).',
      labelNames: ['service', 'table'] as const,
    }),
);

/** 需要监控行数的大表（白名单常量，用于 `"table"` 拼接，无注入风险）。 */
const MONITORED_TABLES = [
  'download_events',
  'download_sessions',
  'audit_logs',
  'system_logs',
  'gateway_metrics',
  'releases',
  'release_assets',
  'sync_jobs',
] as const;

/**
 * 后台采样所有受监控表的行数并写 gauge。
 *
 * 使用 `MAX(id)` 近似行数：所有受监控表均为 `id INTEGER PRIMARY KEY AUTOINCREMENT`，
 * `MAX(id)` 走主键索引（远快于 COUNT(*) 全表扫描），避免大表采样阻塞 better-sqlite3
 * 单连接。自增主键下 MAX(id) 与 COUNT(*) 仅在有删除空洞时略有偏差，对水位监控足够。
 *
 * 逐表 try/catch，单表失败不阻塞其它表；表不存在（迁移未应用）时静默置 0。
 * 使用 rawPrepare 绕过计时，避免后台采样 COUNT 污染业务查询指标。
 */
export function sampleTableRows(rawDb: Database.Database, service: string): void {
  const prepare = rawPrepare(rawDb);
  for (const table of MONITORED_TABLES) {
    try {
      const row = prepare(`SELECT MAX(id) AS c FROM "${table}"`).get() as
        | { c: number | bigint | null }
        | undefined;
      const n = Number(row?.c ?? 0);
      tableRows.set({ service, table }, Number.isFinite(n) ? n : 0);
    } catch {
      tableRows.set({ service, table }, 0);
      logger.debug('table_row_sample_failed', { table });
    }
  }
}
