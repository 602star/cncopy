/**
 * better-sqlite3 慢查询 / 锁竞争观测。
 *
 * 通过包装 `prepare()` 拦截 `get/all/run/iterate`，用 `process.hrtime.bigint()`
 * 计时（纳秒级、零 I/O）。代价极小：每次查询一次计时 + 若干 counter/histogram 更新。
 * 由于 better-sqlite3 是同步单连接，慢查询会阻塞 Node 事件循环，因此这是最关键的
 * 可靠性指标。
 *
 * 性能要点：同一 statement 的 SQL 固定，操作类型（op）在 `prepare` 阶段解析一次、
 * 闭包捕获，避免每次执行都跑正则。
 */
import { statSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { Histogram, Counter, Gauge } from 'prom-client';
import { createLogger } from '@cncopy/shared';
import { registerOrReuse } from './registry';
import { slowQueryThresholdMs } from './threshold';

const logger = createLogger('observability');

// ---- 指标 ----

const queryTotal = registerOrReuse<Counter>(
  'cncopy_sqlite_queries_total',
  () =>
    new Counter({
      name: 'cncopy_sqlite_queries_total',
      help: 'Total SQLite query executions.',
      labelNames: ['service', 'op'] as const,
    }),
);

const queryDuration = registerOrReuse<Histogram>(
  'cncopy_sqlite_query_duration_seconds',
  () =>
    new Histogram({
      name: 'cncopy_sqlite_query_duration_seconds',
      help: 'SQLite query duration in seconds.',
      labelNames: ['service', 'op'] as const,
      buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    }),
);

const slowTotal = registerOrReuse<Counter>(
  'cncopy_sqlite_slow_queries_total',
  () =>
    new Counter({
      name: 'cncopy_sqlite_slow_queries_total',
      help: 'SQLite queries exceeding the slow-query threshold.',
      labelNames: ['service', 'op'] as const,
    }),
);

const lockedTotal = registerOrReuse<Counter>(
  'cncopy_sqlite_locked_total',
  () =>
    new Counter({
      name: 'cncopy_sqlite_locked_total',
      help: 'SQLite operations that failed due to lock contention (database is locked / busy timeout).',
      labelNames: ['service', 'op'] as const,
    }),
);

const dbSizeBytes = registerOrReuse<Gauge>(
  'cncopy_sqlite_db_size_bytes',
  () =>
    new Gauge({
      name: 'cncopy_sqlite_db_size_bytes',
      help: 'SQLite file sizes in bytes (main / wal / shm).',
      labelNames: ['service', 'file'] as const,
    }),
);

// ---- 辅助 ----

/** 从 SQL 文本提取操作类型，用于标签。参数化模板不含值，但首关键字稳定。 */
function opOf(sql: string): string {
  const m = /^\s*(SELECT|INSERT|UPDATE|DELETE|PRAGMA|REPLACE|CREATE|DROP|ALTER|VACUUM|BEGIN|COMMIT|ROLLBACK)/i.exec(
    sql,
  );
  return m?.[1]?.toUpperCase() ?? 'OTHER';
}

/** SQL 文本压缩空白 + 截断，避免日志过长；参数化模板不含值，无需真正脱敏。 */
function redactSql(sql: string, max = 200): string {
  const compact = sql.replace(/\s+/g, ' ').trim();
  return compact.length > max ? compact.slice(0, max) + '…' : compact;
}

/** 判断是否为锁竞争错误（busy_timeout 耗尽 / 死锁）。 */
function isLockError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /database is locked|busy|deadlock|SQLITE_BUSY/i.test(msg);
}

// 慢查询日志去抖：同一 service+op 在窗口内只 warn 一次，避免密集慢查询刷屏。
const SLOW_LOG_DEBOUNCE_MS = 10_000;
const lastSlowLogAt = new Map<string, number>();

function shouldLogSlow(service: string, op: string): boolean {
  const key = `${service}:${op}`;
  const now = Date.now();
  const last = lastSlowLogAt.get(key);
  if (last !== undefined && now - last < SLOW_LOG_DEBOUNCE_MS) return false;
  lastSlowLogAt.set(key, now);
  return true;
}

/** 单次查询的观测点（op 已在上层 prepare 阶段解析）。 */
function observeQuery(service: string, op: string, sql: string, ms: number): void {
  queryTotal.inc({ service, op });
  queryDuration.observe({ service, op }, ms / 1000);
  if (ms >= slowQueryThresholdMs()) {
    slowTotal.inc({ service, op });
    if (shouldLogSlow(service, op)) {
      logger.warn('slow_query', {
        service,
        op,
        duration_ms: Math.round(ms * 10) / 10,
        threshold_ms: slowQueryThresholdMs(),
        sql: redactSql(sql),
      });
    }
  }
}

type ExecMethod = 'get' | 'all' | 'run' | 'iterate';

/** 保存原始 prepare 的符号键，供后台采样循环绕过计时（避免观测者污染指标）。 */
export const RAW_PREPARE = Symbol.for('cncopy.observability.rawPrepare');

/** 取原始（未计时）prepare。用于内部采样 COUNT 等不应计入业务指标的查询。 */
export function rawPrepare(db: Database.Database): Database.Database['prepare'] {
  const raw = (db as unknown as Record<symbol, Database.Database['prepare'] | undefined>)[RAW_PREPARE];
  return raw ?? db.prepare.bind(db);
}

/**
 * 包装 better-sqlite3 实例，拦截 prepare 产出的 Statement 执行方法并计时。
 * 返回原实例（原地改写 prepare），保持类型兼容，调用方无需改代码。
 */
export function instrumentDb(db: Database.Database, service: string): Database.Database {
  const origPrepare = db.prepare.bind(db);

  // 记录原始 prepare，供 rawPrepare() 取用（后台采样不应计入业务查询指标）。
  (db as unknown as Record<symbol, Database.Database['prepare']>)[RAW_PREPARE] = origPrepare;

  // @ts-expect-error 有意替换 prepare 以注入计时，保持签名一致。
  db.prepare = (source: string) => {
    const stmt = origPrepare(source) as Database.Statement & {
      [k: string]: unknown;
    };
    // 操作类型在 prepare 阶段解析一次，执行路径闭包复用。
    const op = opOf(source);

    for (const method of ['get', 'all', 'run', 'iterate'] as ExecMethod[]) {
      const origExec = (stmt[method] as (...args: unknown[]) => unknown).bind(stmt);
      (stmt as Record<string, unknown>)[method] = (...args: unknown[]) => {
        const t0 = process.hrtime.bigint();
        try {
          return origExec(...args);
        } catch (err) {
          if (isLockError(err)) {
            lockedTotal.inc({ service, op });
            logger.warn('sqlite_locked', { service, op, error: (err as Error).message });
          }
          throw err;
        } finally {
          const ms = Number(process.hrtime.bigint() - t0) / 1e6;
          observeQuery(service, op, source, ms);
        }
      };
    }

    return stmt;
  };

  return db;
}

/** 更新 SQLite 文件大小指标（主文件 + wal + shm）。由后台采样循环调用。 */
export function reportDbSize(service: string, mainPath: string): void {
  const files: Array<[string, string]> = [
    ['main', mainPath],
    ['wal', mainPath + '-wal'],
    ['shm', mainPath + '-shm'],
  ];
  for (const [tag, p] of files) {
    try {
      // Runtime database files are mounted data, never deployment assets.
      const st = statSync(/* turbopackIgnore: true */ p);
      if (st.isFile()) dbSizeBytes.set({ service, file: tag }, st.size);
    } catch {
      dbSizeBytes.set({ service, file: tag }, 0);
    }
  }
}

// 仅跨进程传输累计计数，不传 SQL、参数或请求信息。
export async function sqliteTotals(service: string) {
  const count = async (counter: Counter) =>
    (await counter.get()).values.reduce(
      (sum, v) => sum + (v.labels.service === service ? v.value : 0),
      0,
    );
  const [queries, slow, locks] = await Promise.all([queryTotal, slowTotal, lockedTotal].map(count));
  return { at: Date.now(), queries, slow, locks, threshold: slowQueryThresholdMs() };
}
