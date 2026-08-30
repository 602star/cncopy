import { createPool } from '@cncopy/db';

type Pool = ReturnType<typeof createPool>;

// Next.js 开发模式会热重载模块,用 globalThis 单例避免重复创建连接池。
const g = globalThis as unknown as { __cncopyAdminPool?: Pool };

export function getPool(): Pool {
  if (!g.__cncopyAdminPool) {
    g.__cncopyAdminPool = createPool();
  }
  return g.__cncopyAdminPool;
}
