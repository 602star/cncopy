import { NextResponse } from 'next/server';
import { adSlots, createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 列出全部标准广告位定义(含高度/格式白名单/开关)。 */
export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const list = await db.select().from(adSlots).orderBy(adSlots.id);
  return NextResponse.json({ slots: list });
}
