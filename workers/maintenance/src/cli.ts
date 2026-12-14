import { startQuotaRecovery, recoverQuota } from './quota-recovery';
import { createConnection, createDb } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import { runMaintenance, maintenanceIntervalMs } from './maintenance';
import { runBackupCycle, startBackupScheduler } from './backup-scheduler';

/**
 * Maintenance Worker 独立进程入口。
 *
 * 用法：
 *   pnpm --filter @cncopy/maintenance start        # 常驻循环（默认每 5 分钟一轮）
 *   pnpm --filter @cncopy/maintenance run-once     # 单次常规维护
 *   pnpm --filter @cncopy/maintenance backup-once  # 独立检查完整备份是否到期
 */

const logger = createLogger('maintenance-worker');

async function runOnceCycle(): Promise<void> {
  const conn = createConnection();
  const db = createDb(conn);
  try {
    if (process.argv.includes('--quota-once')) {
      recoverQuota(db);
      return;
    }
    if (process.argv.includes('--backup-once')) {
      const result = await runBackupCycle(db);
      if (result.status === 'error') throw new Error(result.message);
      return;
    }
    const report = await runMaintenance(db);
    logger.info('maintenance run-once completed', {
      durationMs: report.durationMs,
      results: report.results.map((r) => ({ task: r.task, status: r.status })),
    });
  } finally {
    conn.close();
  }
}

async function runLoop(): Promise<void> {
  const conn = createConnection();
  const db = createDb(conn);
  const interval = maintenanceIntervalMs();
  logger.info('maintenance worker started', { intervalMs: interval });

  let inFlight: Promise<void> | null = null;
  let stopping = false;

  const runGuarded = (label: string): Promise<void> => {
    if (inFlight || stopping) {
      logger.warn('maintenance cycle skipped (previous cycle still running or stopping)', {
        label,
      });
      return Promise.resolve();
    }
    inFlight = (async () => {
      try {
        const report = await runMaintenance(db);
        logger.info(`${label} maintenance cycle completed`, {
          durationMs: report.durationMs,
          results: report.results.map((r) => ({ task: r.task, status: r.status })),
        });
      } catch (err) {
        logger.error(`${label} maintenance cycle failed`, { error: String(err) });
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };

  const stopRecovery = startQuotaRecovery(() => db);
  const stopBackup = startBackupScheduler(() => db);
  // 启动后立即执行一轮
  await runGuarded('initial');

  // 定时循环（带防重入保护）
  const timer = setInterval(() => {
    void runGuarded('scheduled');
  }, interval);

  // 优雅退出：等待当前轮次完成后再关闭连接
  const cleanup = () => {
    if (stopping) return;
    stopping = true;
    stopRecovery();
    clearInterval(timer);
    Promise.all([inFlight, stopBackup()])
      .catch(() => {})
      .finally(() => {
        conn.close();
        logger.info('maintenance worker stopped');
        process.exit(0);
      });
  };
  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);
}

const shouldRunOnce =
  process.argv.includes('--quota-once') ||
  process.argv.includes('--run-once') ||
  process.argv.includes('--backup-once');

if (shouldRunOnce) {
  runOnceCycle()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('maintenance run-once failed', { error: String(err) });
      process.exit(1);
    });
} else {
  runLoop().catch((err) => {
    logger.error('maintenance worker failed', { error: String(err) });
    process.exit(1);
  });
}
