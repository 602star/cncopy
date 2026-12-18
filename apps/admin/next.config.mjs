import { fileURLToPath } from 'node:url';

import { buildInfo } from '../../scripts/version.mjs';

const { version, commit } = buildInfo();

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  env: { CNCOPY_BUILD_VERSION: version, CNCOPY_BUILD_COMMIT: commit },
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  // admin 未使用 next/image 优化，关闭以彻底避免打包 ~21MB 的 sharp / libvips
  images: { unoptimized: true },
  // Trace workspace dependencies outside apps/<name>.
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@cncopy/shared', '@cncopy/db', '@cncopy/ui', '@cncopy/maintenance', '@cncopy/updater'],
  // nodemailer 的 ESM/CJS 入口及动态资源一起保留，供服务端告警使用。
  serverExternalPackages: ['nodemailer', 'drizzle-orm'],
  outputFileTracingIncludes: {
    '/*': ['../../node_modules/.pnpm/nodemailer@*/node_modules/nodemailer/dist/**/*'],
  },
  outputFileTracingExcludes: {
    '*': [
      './data/**',
      '../../data/**',
      './backups/**',
      '../../backups/**',
      './.e2e-data/**',
      '../../.e2e-data/**',
      '../../node_modules/.pnpm/sharp@*/**',
      '../../node_modules/.pnpm/@img+sharp*/**',
    ],
  },
};

export default nextConfig;
