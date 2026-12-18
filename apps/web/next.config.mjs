import { fileURLToPath } from 'node:url';
import { withSentryConfig } from '@sentry/nextjs';

import { buildInfo } from '../../scripts/version.mjs';

const { version, commit } = buildInfo();

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  env: { CNCOPY_BUILD_VERSION: version, CNCOPY_BUILD_COMMIT: commit },
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // Trace workspace dependencies outside apps/<name>.
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@cncopy/shared', '@cncopy/db', '@cncopy/ui'],
  serverExternalPackages: ['nodemailer'],
  outputFileTracingIncludes: {
    '/*': ['../../node_modules/.pnpm/nodemailer@*/node_modules/nodemailer/dist/**/*'],
  },
  outputFileTracingExcludes: {
    '*': ['./data/**', '../../data/**', './backups/**', '../../backups/**', './.e2e-data/**', '../../.e2e-data/**'],
  },
};

// Sentry 为可选接入：未配置 DSN 时完全跳过，不影响常规构建。
// 服务端看 SENTRY_DSN，浏览器端看 NEXT_PUBLIC_SENTRY_DSN（二者任一存在即启用）。
const sentryEnabled = Boolean(process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN);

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
