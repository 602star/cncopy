import { getBuildInfo } from '@cncopy/shared/build-info';
import { NextResponse } from 'next/server';
import { createLogger } from '@cncopy/shared';
import { createPool, ping } from '@cncopy/db';

export const runtime = 'nodejs';

const logger = createLogger('web');

export async function GET(): Promise<NextResponse> {
  let dbUp = false;
  const db = createPool();
  try {
    dbUp = await ping(db);
  } finally {
    db.close();
  }

  const status = dbUp ? 'ok' : 'degraded';
  logger.info('health_check', { status, db: dbUp ? 'up' : 'down' });

  return NextResponse.json(
    {
      ...getBuildInfo(),
      status,
      db: dbUp ? 'up' : 'down',
      // 单机部署语义:限流为进程内存储、站点解析有进程内 TTL,便于横向扩容前判断。
      deployment: {
        mode: 'single-instance',
        rate_limit: 'in-memory',
        site_cache_ttl_seconds: 15,
        site_cache_invalidation: 'sqlite-data-version',
      },
    },
    { status: dbUp ? 200 : 503 },
  );
}
