/**
 * Next.js instrumentation hook（App Router）。
 *
 * 仅在配置了 SENTRY_DSN 时加载 Sentry 服务端 SDK（未配置时整条链保持 no-op，
 * 不影响常规构建与启动）。web 应用 API 路由均为 nodejs runtime，故不加载 edge 配置。
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { replayAdEvents } = await import('./lib/ad-events');
    const { replayDownloadEvents } = await import('./lib/events');
    replayAdEvents();
    replayDownloadEvents();
  }
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SENTRY_DSN) {
    await import('./sentry.server.config');
  }
}
