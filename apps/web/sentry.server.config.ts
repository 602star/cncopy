import * as Sentry from '@sentry/nextjs';

/**
 * 服务端（Node.js runtime）Sentry 初始化。
 *
 * 仅在配置了 SENTRY_DSN 时由 withSentryConfig 构建插件自动加载本文件；
 * 未配置时整个 SDK 都是 no-op，不影响常规构建。
 */
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV ?? 'development',
  tracesSampleRate: 0.1,
});
