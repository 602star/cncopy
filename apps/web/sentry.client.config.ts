import * as Sentry from '@sentry/nextjs';

/**
 * 前端（浏览器）Sentry 初始化。
 *
 * 仅在配置了 NEXT_PUBLIC_SENTRY_DSN 时由 withSentryConfig 的构建插件自动加载本文件；
 * 未配置时整个 SDK 都是 no-op，不影响常规构建。browserTracingIntegration 会自动采集
 * Web Vitals（LCP / CLS / INP / FID），顺带补齐 RUM 监控。
 */
Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV ?? 'development',
  tracesSampleRate: 0.1,
  integrations: [Sentry.browserTracingIntegration()],
});
