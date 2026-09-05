import { createPool, resolveDbFile } from '@cncopy/db';
import { attachObservability } from '@cncopy/observability';

type Pool = ReturnType<typeof createPool>;

const g = globalThis as unknown as { __cncopyWebPool?: Pool };

/** 读取 settings 表单值（web 侧无 settings 依赖时直接返回 null，阈值走 env/默认）。 */
async function readSetting(): Promise<string | null> {
  // web 侧不引入 settings 读写，慢查询阈值走 env / 默认值。
  return null;
}

export function getPool(): Pool {
  if (!g.__cncopyWebPool) {
    const pool = createPool();
    g.__cncopyWebPool = attachObservability(pool, 'web', {
      readSetting,
      dbPath: resolveDbFile(),
    });
  }
  return g.__cncopyWebPool;
}
