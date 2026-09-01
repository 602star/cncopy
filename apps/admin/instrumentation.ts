/**
 * Next.js instrumentation hook（依据 V1_IMPLEMENTATION_PLAN.md §25.2）。
 *
 * 在服务端启动时注册 Maintenance Worker 定时循环（默认每 5 分钟）。
 * 仅在 Node.js runtime 侧执行，Edge runtime 不加载。
 *
 * 注意：@cncopy/db 依赖 better-sqlite3，@cncopy/shared 依赖 node:crypto，均为
 * Node 原生能力。若在文件顶部静态 import，Next.js 为 Edge runtime 打包本文件时
 * 会触发 `__import_unsupported is not defined` 及大量 Node API 警告。因此这里
 * 一律在 NEXT_RUNTIME 守卫内用动态 import() 延迟加载（官方推荐做法；直接给
 * instrumentation 文件加 `export const runtime = 'nodejs'` 并不能阻止 Edge 打包）。
 */

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== 'nodejs') {
    return;
  }

  const [
    { createDb },
    { createLogger },
    { getPool },
    { runMaintenance, maintenanceIntervalMs },
  ] = await Promise.all([
    import('@cncopy/db'),
    import('@cncopy/shared'),
    import('./lib/db'),
    import('@cncopy/maintenance'),
  ]);

  const logger = createLogger('admin-instrumentation');
  const interval = maintenanceIntervalMs();
  logger.info('maintenance worker registered', { intervalMs: interval });

  // 启动后立即执行一轮
  const db = createDb(getPool());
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
    logger.info('maintenance worker stopped');
  };
  // 通过 globalThis 间接访问 process，避免 Turbopack 在 Edge 打包时静态检测到
  // `process.on` 而刷出 "Node.js API not supported in Edge Runtime" 警告。
  // 本段代码仅在 Node.js runtime 下执行（上方已有 NEXT_RUNTIME 守卫）。
  const proc = (globalThis as { process?: { on?: (event: string, listener: () => void) => void } }).process;
  proc?.on?.('SIGTERM', cleanup);
  proc?.on?.('SIGINT', cleanup);
}
