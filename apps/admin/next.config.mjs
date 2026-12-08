import { fileURLToPath } from 'node:url';
import { withSentryConfig } from '@sentry/nextjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // Trace workspace dependencies outside apps/<name>.
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@cncopy/shared', '@cncopy/db', '@cncopy/ui', '@cncopy/maintenance', '@cncopy/updater'],
  // ip2region 内部用 __dirname 相对路径读 data/*.db，须保持外部化（不被打包），
  // 否则 bundle 后路径错位、来源地址静默降级为空。
  // nodemailer 的 ESM/CJS 入口及动态资源一起保留，供服务端告警使用。
  serverExternalPackages: ['ip2region', 'nodemailer', 'drizzle-orm'],
  // 其离线数据（data/*.db）在运行时通过 fs.readFileSync 读取，不会被静态 import
  // 追踪到，需显式打入 standalone 输出。
  outputFileTracingIncludes: {
    '/*': ['../../node_modules/.pnpm/nodemailer@*/node_modules/nodemailer/dist/**/*'],
    '/api/auth/login': ['../../node_modules/.pnpm/ip2region@*/node_modules/ip2region/data/*.db'],
  },
};

// Sentry 为可选接入：未配置 SENTRY_DSN 时完全跳过，不影响常规构建。
const sentryEnabled = Boolean(process.env.SENTRY_DSN);

export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: true,
      telemetry: false,
      sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
    })
  : nextConfig;
