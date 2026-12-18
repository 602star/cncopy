/**
 * Next.js 服务端启动钩子：在 Node.js 运行时内嵌启动后台维护 Worker，
 * 省去独立的 maintenance 容器，简化部署与后续 Web 一键更新。
 *
 * 如需关闭内嵌维护任务（例如 E2E 或外部 cron 独立调度），设置：
 *   EMBEDDED_MAINTENANCE=false
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  // 若未显式配置 APP_SECRET 且存在持久化目标路径，首次启动自动生成主密钥文件
  const { ensureAppSecretFile } = await import('@cncopy/shared/app-secret');
  ensureAppSecretFile();

  if (process.env.AUTO_MIGRATE === 'true') {
    const { runMigrations } = await import('@cncopy/db');
    runMigrations();
  }

  // 挂载有界异步 SystemLogSink：自动把 warn/error 日志脱敏批量写入 system_logs
  const { attachSystemLogSink, createDb } = await import('@cncopy/db');
  const { getPool } = await import('./lib/db');
  attachSystemLogSink(() => createDb(getPool()));

  if (process.env.NODE_ENV === 'production') {
    const { kickIntake } = await import('./lib/intake');
    kickIntake(createDb(getPool()));
    const { refreshWork } = await import('./lib/fleet');
    const refresh = () => {
      try {
        refreshWork(createDb(getPool()));
      } catch (error) {
        console.error('fleet refresh failed', error);
      }
    };
    setInterval(refresh, 300000).unref();
    setTimeout(refresh, 5000).unref();
  }
  if (process.env.EMBEDDED_GITHUB_SYNC === 'true') {
    const { startSyncScheduler } = await import('./lib/sync-runner');
    startSyncScheduler();
  }
  if (process.env.EMBEDDED_MAINTENANCE === 'false') return;

  const { startEmbeddedMaintenance } = await import('./lib/embedded-maintenance');
  startEmbeddedMaintenance();
}
