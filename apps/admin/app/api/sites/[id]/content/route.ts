import { NextResponse } from 'next/server';
import { eq } from '@cncopy/db';
import { createDb, getSiteContentJson, projects, sites, upsertSiteContentJson } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import {
  contentSlug,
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

/** 解析站点与其内容目录键(slug 优先,回退 project.key,与 web site-resolver 一致)。 */
async function resolveSite(db: ReturnType<typeof createDb>, siteId: number) {
  const rows = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  const site = rows[0];
  if (!site) return null;
  const proj = (
    await db.select({ key: projects.key }).from(projects).where(eq(projects.id, site.project_id)).limit(1)
  )[0];
  const slug = contentSlug(site.slug, proj?.key ?? String(site.id));
  return { site, slug };
}

/** GET — 读取站点内容 JSON(DB 优先,文件系统回退;缺失时返回空内容)。 */
export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) return NextResponse.json({ error: 'invalid_id' }, { status: 400 });

  const db = createDb(getPool());
  const resolved = await resolveSite(db, siteId);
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
  const resolved = await resolveSite(db, siteId);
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
