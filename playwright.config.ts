import { defineConfig, devices } from '@playwright/test';

/**
 * 最小 E2E 套件(用户要求的 5 条左右核心回归)。
 *
 * 前置:CI 中先 migrate + seed,再 build,最后以 `next start` 拉起 web/admin。
 * 本地运行:`pnpm e2e`(web: http://localhost:3456, admin: http://localhost:3457)。
 *
 * 说明:
 * - web 端点走 Host 解析,seed 已将 `localhost` 作为 demo 租户 PRIMARY host,
 *   因此直接访问 127.0.0.1:3456 即可命中演示站;
 * - admin 登录密码来自 ADMIN_PASSWORD 环境变量(dev 未配置时用默认密码)。
 */

const isCI = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: isCI ? 1 : 0,
  workers: 1,
  reporter: isCI ? [['github'], ['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: process.env.E2E_WEB_BASE_URL ?? 'http://127.0.0.1:3456',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
