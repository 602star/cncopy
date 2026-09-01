import { createDb, createPool } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import { runMaintenance, maintenanceIntervalMs } from './maintenance';

/**
 * Maintenance Worker 独立进程入口。
 *
 * 用法：
 *   pnpm --filter @cncopy/maintenance start        # 常驻循环（默认每 5 分钟一轮）
 *   pnpm --filter @cncopy/maintenance run-once     # 单次运行后退出（cron / systemd timer 友好）
 */

const logger = createLogger('maintenance-worker');

async function runOnceCycle(): Promise<void> {
  const pool = createPool();
  const db = createDb(pool);
  try {
    const report = await runMaintenance(db);
    logger.info('maintenance run-once completed', {
      durationMs: report.durationMs,
      results: report.results.map((r) => ({ task: r.task, status: r.status })),
    });
  } finally {
    pool.close();
  }
}

async function runLoop(): Promise<void> {
  const pool = createPool();
  const db = createDb(pool);
  const interval = maintenanceIntervalMs();
  logger.info('maintenance worker started', { intervalMs: interval });

  // 启动后立即执行一轮
  try {
    const report = await runMaintenance(db);
    logger.info('initial maintenance cycle completed', {
      durationMs: report.durationMs,
      results: report.results.map((r) => ({ task: r.task, status: r.status })),
    });
  } catch (err) {
    logger.error('initial maintenance cycle failed', { error: String(err) });
  }

  // 定时循环
  const timer = setInterval(async () => {
    try {
      const report = await runMaintenance(db);
      logger.info('maintenance cycle completed', {
        durationMs: report.durationMs,
        results: report.results.map((r) => ({ task: r.task, status: r.status })),
      });
    } catch (err) {
      logger.error('maintenance cycle failed', { error: String(err) });
    }
  }, interval);

  // 优雅退出
  const cleanup = () => {
    clearInterval(timer);
    pool.close();
    logger.info('maintenance worker stopped');
    process.exit(0);
  };
  process.on('SIGTERM', cleanup);
  process.on('SIGINT', cleanup);
}

const shouldRunOnce = process.argv.includes('--run-once');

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
