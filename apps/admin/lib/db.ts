import { createPool, resolveDbFile, createDb, settings, eq } from '@cncopy/db';
import { attachObservability } from '@cncopy/observability';

type Pool = ReturnType<typeof createPool>;

// Next.js 开发模式会热重载模块,用 globalThis 单例避免重复创建连接池。
const g = globalThis as unknown as { __cncopyAdminPool?: Pool };

export function getPool(): Pool {
  if (!g.__cncopyAdminPool) {
    const pool = createPool();

    // 读取 settings 表单值（用于慢查询阈值热更新）。直接捕获 pool，避免递归调用 getPool()。
    async function readSetting(key: string): Promise<string | null> {
      try {
        const db = createDb(pool);
        const rows = await db
          .select({ value: settings.value })
          .from(settings)
          .where(eq(settings.key, key))
          .limit(1);
        return rows[0]?.value ?? null;
      } catch {
        return null;
      }
    }

    g.__cncopyAdminPool = attachObservability(pool, 'admin', {
      readSetting,
      dbPath: resolveDbFile(),
    });
  }
  return g.__cncopyAdminPool;
}
