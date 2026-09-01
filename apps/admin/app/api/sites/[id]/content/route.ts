import { NextResponse } from 'next/server';
import { createDb, getSiteContentJson, upsertSiteContentJson } from '@cncopy/db';
import { createSiteResolver } from '@cncopy/site-resolver';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import {
  parseSiteContent,
  readSiteContentFile,
  serializeSiteContent,
  writeSiteContentFile,
} from '@cncopy/site-bundle';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 站点解析权威实现来自 @cncopy/site-resolver(与 web 一致,不再复制)。 */
const { resolveSiteById } = createSiteResolver({ getDb: () => createDb(getPool()) });

/** GET — 读取站点内容 JSON(DB 优先,文件系统回退;缺失时返回空内容)。 */
export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) return NextResponse.json({ error: 'invalid_id' }, { status: 400 });

  const db = createDb(getPool());
  const resolved = await resolveSiteById(siteId);
  if (!resolved) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  try {
    const json = await getSiteContentJson(db, resolved.site.id);
    if (json !== null) {
      return NextResponse.json(parseSiteContent(JSON.parse(json)));
    }
  } catch {
    // DB 读取失败（表未迁移等）回退文件系统。
  }
  return NextResponse.json(readSiteContentFile(resolved.slug));
}

/** PUT — 写入站点内容 JSON(规范化 + 确定性序列化)。 */
export async function PUT(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) return NextResponse.json({ error: 'invalid_id' }, { status: 400 });

  const db = createDb(getPool());
  const resolved = await resolveSiteById(siteId);
  if (!resolved) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  try {
    const content = parseSiteContent(body);
    const json = serializeSiteContent(content);

    // 双写：DB 为主事实源，文件系统作为回滚副本。
    await upsertSiteContentJson(db, resolved.site.id, json);
    const filePath = writeSiteContentFile(resolved.slug, content);

    await writeAudit({
      action: 'site.content.update',
      entity_type: 'site',
      entity_id: siteId,
      before: { slug: resolved.slug },
      after: { slug: resolved.slug, updated: true, persisted: 'db+file' },
      ip: clientIp(request),
    });

    return NextResponse.json({ ok: true, path: filePath, persisted: 'db+file' });
  } catch {
    return NextResponse.json({ error: 'write_error' }, { status: 500 });
  }
}
