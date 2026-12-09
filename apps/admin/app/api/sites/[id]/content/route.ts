import { NextResponse } from 'next/server';
import { createDb, contentRevision, ContentConflictError, saveContentDraft, publishContentDraft } from '@cncopy/db';
import { createSiteResolver } from '@cncopy/site-resolver';
import { editorContent, validatedContentJson, syncPublishedContentFile, parseSiteContent,
  readSiteContentFile } from '@cncopy/site-bundle';
import { getSiteContentJson } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';
type Params = { params: Promise<{ id: string }> };
const noStore = { 'Cache-Control': 'private, no-store' };
const { resolveSiteById } = createSiteResolver({ getDb: () => createDb(getPool()) });
async function context(request: Request, params: Params['params']) {
  if (!(await isAuthenticated(request))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  const resolved = await resolveSiteById(id);
  if (!resolved) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return { db: createDb(getPool()), id, slug: resolved.slug };
}
function failure(error: unknown) {
  if (error instanceof ContentConflictError) return NextResponse.json({ error: 'content_conflict', message: error.message }, { status: 409 });
  return NextResponse.json({ error: 'validation_failed', message: error instanceof Error ? error.message : '内容操作失败' }, { status: 400 });
}
export async function GET(request: Request, { params }: Params) {
  const ctx = await context(request, params);
  if (ctx instanceof NextResponse) return ctx;
  const { db, id, slug } = ctx;
  const url = new URL(request.url);
  if (url.searchParams.get('mode') === 'editor') {
    return NextResponse.json(editorContent(db, id, slug), { headers: noStore });
  }
  const revisionId = Number(url.searchParams.get('revision'));
  if (revisionId) {
    const revision = contentRevision(db, id, revisionId);
    return revision ? NextResponse.json(parseSiteContent(JSON.parse(revision.content_json)), { headers: noStore })
      : NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const json = await getSiteContentJson(db, id);
  return NextResponse.json(json ? parseSiteContent(JSON.parse(json)) : readSiteContentFile(slug), { headers: noStore });
}
export async function PUT(request: Request, { params }: Params) {
  const ctx = await context(request, params);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const body = await request.json();
    if (!Number.isSafeInteger(body.version) || body.version < 0) throw new Error('请刷新编辑器后保存草稿');
    editorContent(ctx.db, ctx.id, ctx.slug);
    saveContentDraft(ctx.db, ctx.id, validatedContentJson(body.content), body.version);
    return NextResponse.json(editorContent(ctx.db, ctx.id, ctx.slug), { headers: noStore });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request, { params }: Params) {
  const ctx = await context(request, params);
  if (ctx instanceof NextResponse) return ctx;
  try {
    const body = await request.json();
    if (!Number.isSafeInteger(body.version) || body.version < 0) throw new Error('版本号不合法');
    if (body.action === 'publish') {
      if (!Number.isSafeInteger(body.revision_id)) throw new Error('请选择草稿版本');
      publishContentDraft(ctx.db, ctx.id, body.revision_id, body.version);
      syncPublishedContentFile(ctx.db, ctx.id, ctx.slug);
    } else if (body.action === 'restore') {
      const revision = contentRevision(ctx.db, ctx.id, body.revision_id);
      if (!revision) return NextResponse.json({ error: 'not_found' }, { status: 404 });
      saveContentDraft(ctx.db, ctx.id, revision.content_json, body.version, `restore:${revision.id}`);
    } else if (body.action === 'sync-file') {
      syncPublishedContentFile(ctx.db, ctx.id, ctx.slug);
    } else { throw new Error('操作不合法'); }
    return NextResponse.json(editorContent(ctx.db, ctx.id, ctx.slug), { headers: noStore });
  } catch (error) { return failure(error); }
}
