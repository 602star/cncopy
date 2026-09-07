/**
 * 前端错误上报（客户端）。
 *
 * 仅在配置了 NEXT_PUBLIC_SENTRY_DSN 时动态加载 Sentry 并上报异常；未配置时静默跳过。
 * 用动态 import 而非顶层 import，避免在未启用 Sentry 时把 SDK 打进主包。
 */
export function reportClientError(error: unknown): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  void import('@sentry/nextjs')
    .then((Sentry) => {
      Sentry.captureException(error);
    })
    .catch(() => {
      // 上报失败不影响错误边界兜底。
    });
}
