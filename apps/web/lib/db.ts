import { createPool } from '@cncopy/db';

type Pool = ReturnType<typeof createPool>;

const g = globalThis as unknown as { __cncopyWebPool?: Pool };

export function getPool(): Pool {
  if (!g.__cncopyWebPool) {
    g.__cncopyWebPool = createPool();
  }
  return g.__cncopyWebPool;
}
