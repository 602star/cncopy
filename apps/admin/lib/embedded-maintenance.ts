import { createConnection, createDb } from '@cncopy/db';
import { maintenanceIntervalMs, runMaintenance } from '@cncopy/maintenance';
import { createLogger } from '@cncopy/shared';

const logger = createLogger('embedded-maintenance');

const INITIAL_DELAY_MS = 15_000;

interface GlobalMaintenanceState {
  __cncopyMaintenanceStop?: () => void;
}

/**
 * 在 admin 进程内启动定时维护循环（默认开启，可通过 EMBEDDED_MAINTENANCE=false 关闭）。
 *
 * 幂等：同一进程多次调用只启动一个调度器；单轮未结束前不会重入。
 */
export function startEmbeddedMaintenance(options?: {
  initialDelayMs?: number;
  intervalMs?: number;
  runCycle?: () => Promise<void>;
}): () => void {
  const g = globalThis as typeof globalThis & GlobalMaintenanceState;
  if (g.__cncopyMaintenanceStop) {
    return g.__cncopyMaintenanceStop;
  }

  let running = false;
  let stopped = false;

  const execute =
    options?.runCycle ??
    (async () => {
      const conn = createConnection();
      try {
        const report = await runMaintenance(createDb(conn));
        logger.info('maintenance_cycle_completed', {
          durationMs: report.durationMs,
          tasks: report.results.map((r) => ({ task: r.task, status: r.status })),
        });
      } finally {
        conn.close();
      }
    });

  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await execute();
    } catch (err) {
      logger.error('maintenance_cycle_failed', { error: String(err) });
    } finally {
      running = false;
    }
  };

  const initialDelay = options?.initialDelayMs ?? INITIAL_DELAY_MS;
  const interval = options?.intervalMs ?? maintenanceIntervalMs();

  logger.info('embedded_maintenance_scheduled', {
    initialDelayMs: initialDelay,
    intervalMs: interval,
  });

  const initialTimer = setTimeout(() => {
    void tick();
  }, initialDelay);
  initialTimer.unref();

  const periodicTimer = setInterval(() => {
    void tick();
  }, interval);
  periodicTimer.unref();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(initialTimer);
    clearInterval(periodicTimer);
    if (g.__cncopyMaintenanceStop === stop) {
      delete g.__cncopyMaintenanceStop;
    }
  };

  g.__cncopyMaintenanceStop = stop;
  return stop;
}
