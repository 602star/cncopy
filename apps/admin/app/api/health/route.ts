import { getBuildInfo } from '@cncopy/shared/build-info';
import { NextResponse } from 'next/server';
import { createLogger } from '@cncopy/shared';
import { createPool, ping } from '@cncopy/db';

export const runtime = 'nodejs';

const logger = createLogger('admin');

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
    { ...getBuildInfo(), status, db: dbUp ? 'up' : 'down' },
    { status: dbUp ? 200 : 503 },
  );
}
