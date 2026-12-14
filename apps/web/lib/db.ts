import { createPool, createDb, resolveDbFile, settings, eq } from '@cncopy/db';
import { randomUUID } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';
import {
  sqliteTotals,
  attachObservability,
  setRateLimitKeys,
  setEventBufferDepth,
  setSiteCacheEntries,
} from '@cncopy/observability';

type Pool = ReturnType<typeof createPool>;

const g = globalThis as unknown as { __cncopyWebPool?: Pool };

export function getPool(): Pool {
  if (!g.__cncopyWebPool) {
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

    const file = resolveDbFile() + '.web-metrics.json';
    g.__cncopyWebPool = attachObservability(pool, 'web', {
      readSetting,
      dbPath: resolveDbFile(),
      // 与 admin 共享同一 SQLite 控制库，大表 COUNT 由 admin 单侧采样即可，避免双进程重复扫表。
      sampleTables: false,
      // 上报进程内业务水位（供 Prometheus 从 web /api/metrics 抓取）。
      // 惰性 import 业务模块，避免 db.ts ↔ events.ts/site-resolver.ts 顶层循环依赖。
      onSample: async () => {
        // 跨进程只交换最新一份汇总。独占创建再原子替换，避免给主库增加写事务。
        const tmp = file + '.' + randomUUID();
        try {
          await writeFile(tmp, JSON.stringify(await sqliteTotals('web')), {
            flag: 'wx',
            mode: 0o600,
          });
          await rename(tmp, file);
        } catch {
          await unlink(tmp).catch(() => {});
        }
        const { rateLimitKeyCount } = await import('./rate-limit');
        const { adEventBufferDepth } = await import('./ad-events');
        const { eventBufferDepth } = await import('./events');
        const { getCacheSize } = await import('./site-resolver');
        setRateLimitKeys('web', rateLimitKeyCount());
        setEventBufferDepth('web', eventBufferDepth() + adEventBufferDepth());
        setSiteCacheEntries('web', getCacheSize());
      },
    });
  }
  return g.__cncopyWebPool;
}
