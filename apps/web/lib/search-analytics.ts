import { randomUUID } from 'node:crypto';
import { and, eq, gte, searchVisits } from '@cncopy/db';
import { getConversionDb } from './conversion-db';
import type { NextResponse } from 'next/server';

const name = 'cncopy_search';
const seconds = 1800;
export function publicTerm(raw: string) {
  const term = raw.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  // 忽略邮箱、URL、长数字、疑似下载码和令牌，不存 IP 或账号标识。
  if (
    !/^[\p{L}\p{N} ._+#-]{1,48}$/u.test(term) ||
    /\d{6}|[a-z0-9]{16}|(?:[a-z0-9]{4}[- ]){2}|(?:\d+\.){3}\d+/.test(term)
  )
    return null;
  return term;
}

export function trackSearch(
  request: Request,
  response: NextResponse,
  site: number,
  q: string,
  found: boolean,
) {
  const directory = request.headers.get('x-directory-match');
  if (!['0', '1'].includes(directory ?? '') || request.headers.has('x-cncopy-preview')) return;
  response.headers.set('Cache-Control', 'private, no-store');
  const term = publicTerm(q);
  try {
    const id = randomUUID();
    if (term)
      getConversionDb()
        .insert(searchVisits)
        .values({ id, site_id: site, term, empty: !found && directory === '0' })
        .run();
    response.cookies.set(name, term ? id : '', {
      maxAge: term ? seconds : 0,
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      httpOnly: true,
      sameSite: 'lax',
    });
  } catch {
    /* 统计不可用时仍返回搜索结果 */
  }
}
export function convertSearch(request: Request, site: number) {
  if (request.headers.has('x-cncopy-preview')) return;
  const id = /(?:^|;\s*)cncopy_search=([a-f0-9-]{36})(?:;|$)/.exec(
    request.headers.get('cookie') ?? '',
  )?.[1];
  if (!id) return;
  try {
    getConversionDb()
      .update(searchVisits)
      .set({ converted: true })
      .where(
        and(
          eq(searchVisits.id, id),
          eq(searchVisits.site_id, site),
          eq(searchVisits.converted, false),
          gte(searchVisits.created_at, new Date(Date.now() - seconds * 1000)),
        ),
      )
      .run();
  } catch {
    /* 统计异常不能阻断下载 */
  }
}
