import { NextResponse } from 'next/server';
import { createDb, eq, settings, SETTINGS_KEYS } from '@cncopy/db';
import { getPool } from '@/lib/db';

export const runtime = 'nodejs';

const CACHE_TTL_MS = 15_000;
const g = globalThis as unknown as {
  __cncopyIndexNowKeyCache?: { key: string; expiresAt: number };
};

function readIndexNowKey(): string {
  const now = Date.now();
  if (g.__cncopyIndexNowKeyCache && g.__cncopyIndexNowKeyCache.expiresAt > now) {
    return g.__cncopyIndexNowKeyCache.key;
  }
  let dbKey = '';
  try {
    const row = createDb(getPool())
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, SETTINGS_KEYS.SEO_INDEXNOW_KEY))
      .get();
    dbKey = (row?.value ?? '').trim();
  } catch {
    // fallback to env
  }
  const key = dbKey || (process.env.INDEXNOW_KEY ?? '').trim();
  g.__cncopyIndexNowKeyCache = { key, expiresAt: now + CACHE_TTL_MS };
  return key;
}

/**
 * GET /api/indexnow-key?file=<KEY>.txt（由 proxy.ts 从 /<KEY>.txt 重写而来）
 * 自动响应 IndexNow 协议要求的所有权校验文件，多站点免配 Nginx。
 */
export async function GET(request: Request) {
  const file = (new URL(request.url).searchParams.get('file') ?? '').trim();
  const key = readIndexNowKey();
  if (!key || !file || file !== `${key}.txt`) {
    return new NextResponse('Not Found', { status: 404 });
  }
  return new NextResponse(key, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
