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
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [here('./vitest.setup.ts')],
    include: [here('./apps/web/**/*.test.{ts,tsx}')],
    exclude: ['**/node_modules/**', '**/.next/**', '**/dist/**'],
  },
});