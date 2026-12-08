/**
 * Next.js 服务端启动钩子：在 Node.js 运行时内嵌启动后台维护 Worker，
 * 省去独立的 maintenance 容器，简化部署与后续 Web 一键更新。
 *
 * 如需关闭内嵌维护任务（例如 E2E 或外部 cron 独立调度），设置：
 *   EMBEDDED_MAINTENANCE=false
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  if (process.env.AUTO_MIGRATE === 'true') {
    const { runMigrations } = await import('@cncopy/db');
    runMigrations();
  }

  if (process.env.EMBEDDED_MAINTENANCE === 'false') return;

  const { startEmbeddedMaintenance } = await import('./lib/embedded-maintenance');
  startEmbeddedMaintenance();
}
