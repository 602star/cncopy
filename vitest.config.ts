import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * 根级 Vitest 基座（前端单元/组件测试）。
 *
 * include / setupFiles 用绝对路径锚定仓库根：从任意子包（apps/web / apps/admin）
 * 的 cwd 运行 `vitest` 时，都能稳定定位到测试文件与 setup，避免 glob 相对 cwd
 * 解析导致 "No test files found"。
 */
// Windows 下 fileURLToPath 会产出反斜杠，vitest 的 glob（picomatch）只认正斜杠，
// 这里统一替换，否则 include 在 Windows 上匹配不到任何文件。
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replace(/\\/g, '/');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': here('./apps/web'),
    },
  },
  test: {
    // root 锚定仓库根：coverage.include 的相对 glob 以此为基准，
    // 避免从 apps/web cwd 运行时把 apps/web/** 解析成 apps/web/apps/web/**。
    root: here('.'),
    environment: 'jsdom',
    globals: true,
    setupFiles: [here('./vitest.setup.ts')],
    include: [here('./apps/web/**/*.test.{ts,tsx}')],
    exclude: ['**/node_modules/**', '**/.next/**', '**/dist/**'],
    // 覆盖率基线（含门槛）：apps/web 用户端源码纳入统计。
    // provider=v8 需要 devDependency @vitest/coverage-v8（提升到仓库根，
    // pnpm 严格隔离下从 web cwd 运行 vitest 才能解析到该 provider）。
    // include/exclude 用相对仓库根的 glob（根由 test.root 锚定到仓库根）。
    //
    // thresholds = 棘轮基线：低于基线即失败，防止「加了未覆盖的源码 / 删了测试」
    // 这类静默回退。新增测试后应同步上调。
    //
    // 分两层设门槛（2026-09-18 实测）：
    //  1) 全局：分母包含大量 SSR 页面与 route handler（由 E2E 覆盖，单测覆盖不到），
    //     整体百分比天然偏低，故全局值只作「防大幅回退」的兜底。
    //  2) 分目录：lib/ 与 components/ 才是单测真正能覆盖的面，给出各自门槛，
    //     避免全局低基线掩盖这两处的退化（此前全局 9% 形同虚设）。
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      include: ['apps/web/**/*.{ts,tsx}'],
      thresholds: {
        // 全局兜底：实测 lines/statements 10.3%、functions 42.62%、branches 59.19%。
        lines: 10,
        statements: 10,
        functions: 42,
        branches: 58,
        // 单测可覆盖的核心逻辑层：实测 lines 23.45%、functions 54.28%、branches 64.1%。
        'apps/web/lib/**': {
          lines: 23,
          statements: 23,
          functions: 53,
          branches: 63,
        },
        // 组件层：实测 lines 11.88%、functions 32.69%、branches 56.36%。
        'apps/web/components/**': {
          lines: 11,
          statements: 11,
          functions: 32,
          branches: 55,
        },
      },
      exclude: [
        '**/node_modules/**',
        '**/.next/**',
        '**/dist/**',
        '**/*.test.{ts,tsx}',
        '**/*.d.ts',
        // 构建期/运行时接线配置与 Next 页面骨架，无单元可测试的业务逻辑，
        // 排除以避免把覆盖率基线拉低成纯噪音（保留 app/** 各页面与 lib/** 统计）。
        'apps/web/next.config.*',
        'apps/web/postcss.config.*',
        'apps/web/sentry.*.config.*',
        'apps/web/instrumentation.*',
      ],
    },
  },
});