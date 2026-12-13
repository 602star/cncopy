/**
 * 进程级观测装配：包装 DB 连接 + 启动后台采样循环。
 *
 * web / admin 各自在 lib/db.ts 里调用 `attachObservability(service)` 一次，
 * 返回包装后的 better-sqlite3 实例。内部会：
 *   1. instrumentDb 注入慢查询/锁竞争观测；
 *   2. 启动后台循环：定期刷新慢查询阈值(读 settings 表)、采样大表行数、DB 文件大小。
 */
import type Database from 'better-sqlite3';
import { instrumentDb, reportDbSize } from './sqlite';
import { sampleTableRows } from './tables';
import { refreshSlowQueryThreshold } from './threshold';
import { enableDefaultMetrics, startProcessSampler } from './process';
import { reportServiceUsage } from './usage';
import { setAppInfo } from './appinfo';

/** 后台采样间隔（毫秒）。默认 60s，可 env 覆盖。 */
const SAMPLE_INTERVAL_MS_DEFAULT = 60_000;

function sampleIntervalMs(): number {
  const raw = process.env.OBSERVABILITY_SAMPLE_INTERVAL_MS;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : SAMPLE_INTERVAL_MS_DEFAULT;
}

/**
 * 包装连接并启动采样循环。返回同一实例（已 instrument）。
 * readSetting / dbPath 由调用方注入（web/admin 各自知道 settings 读取方式与 DB 路径）。
 */
export function attachObservability(
  db: Database.Database,
  service: string,
  opts: {
    /** 读取 settings 表单值；无 settings 表时返回 null。 */
    readSetting: (key: string) => Promise<string | null>;
    /** SQLite 主文件路径（用于统计 main/wal/shm 大小）。 */
    dbPath: string;
    /** 是否启用后台采样（默认 true；测试可关）。 */
    enableSampling?: boolean;
    /** 是否采样大表行数 COUNT(*)（默认 true；多进程共享同库时仅需 admin 开启）。 */
    sampleTables?: boolean;
    /**
     * 每轮采样时额外上报业务 gauge（限流键数 / 事件缓冲 / 站点缓存等）。
     * 供 web 进程注入，把进程内业务水位写入 prom-client（供 Prometheus 抓取）。
     * 支持 async（便于惰性 import 业务模块，避免顶层循环依赖）。
     */
    onSample?: () => void | Promise<void>;
  },
): Database.Database {
  instrumentDb(db, service);

  // 进程级默认指标（CPU/内存/事件循环/GC/句柄）——只在首次装配时启用，幂等。
  enableDefaultMetrics();
  // 应用版本信息（version/commit 从 env 注入）。
  setAppInfo(service);

  if (opts.enableSampling === false) return db;

  // 进程占用采样 + 发布到控制库（供 admin 页面展示，含跨进程的 web）。
  // 发布跟采样同节奏（5s），而不是观测循环的 60s：页面本身就每 5s 刷新，
  // 60s 发布会让读数看起来已经陈旧，而且进程刚启动时要等满一分钟才有完整数据。
  startProcessSampler(service, (stats) => reportServiceUsage(db, service, stats));

  const tick = async () => {
    await refreshSlowQueryThreshold(opts.readSetting);
    reportDbSize(service, opts.dbPath);
    // 业务水位 gauge（限流 store / 事件缓冲 / 站点缓存），best-effort。
    try {
      await opts.onSample?.();
    } catch {
      // 业务 gauge 上报失败不影响观测循环。
    }
    // 大表 COUNT 是同步的，用 setImmediate 让出事件循环，避免长时间阻塞。
    if (opts.sampleTables !== false) {
      setImmediate(() => {
        try {
          sampleTableRows(db, service);
        } catch {
          // 采样失败不影响业务。
        }
      });
    }
  };

  void tick(); // 启动后先采样一轮
  const timer = setInterval(() => void tick(), sampleIntervalMs());
  timer.unref?.(); // 不阻止进程退出

  return db;
}
