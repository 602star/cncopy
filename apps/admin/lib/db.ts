import { startSqliteMonitor } from './sqlite-monitor';
import { createConnection, resolveDbFile, createDb, settings, eq, sql, syncJobs } from '@cncopy/db';
import { attachObservability, setSyncJobs } from '@cncopy/observability';

type Pool = ReturnType<typeof createConnection>;

// Next.js 开发模式会热重载模块,用 globalThis 单例避免重复创建连接。
const g = globalThis as unknown as { __cncopyAdminPool?: Pool };

export function getPool(): Pool {
  if (!g.__cncopyAdminPool) {
    const pool = createConnection();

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

    startSqliteMonitor(resolveDbFile());
    g.__cncopyAdminPool = attachObservability(pool, 'admin', {
      readSetting,
      dbPath: resolveDbFile(),
      // 同步任务队列深度（按 status SQL GROUP BY 聚合，避免全表拉取）。
      onSample: async () => {
        try {
          const db = createDb(pool);
          const rows = await db
            .select({ status: syncJobs.status, count: sql<number>`count(*)` })
            .from(syncJobs)
            .groupBy(syncJobs.status);
          for (const r of rows) {
            setSyncJobs('admin', r.status, Number(r.count) || 0);
          }
        } catch {
          // best-effort：sync_jobs 表不存在或查询失败不影响观测循环。
        }
      },
    });
  }
  return g.__cncopyAdminPool;
}
