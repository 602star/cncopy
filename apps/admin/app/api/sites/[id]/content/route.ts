import {
  contentRevision,
  ContentConflictError,
  eq,
  getSiteContentJson,
  projects,
  publishContentDraft,
  saveContentDraft,
  sites,
} from '@cncopy/db';
import {
  contentSlug,
  editorContent,
  validatedContentJson,
  syncPublishedContentFile,
  parseSiteContent,
  readSiteContentFile,
} from '@cncopy/site-bundle';
import { defineIdApi, err, notFound, ok, type ApiDb, type ApiResponse } from '@/lib/api';

export const runtime = 'nodejs';
const noStore = { 'Cache-Control': 'private, no-store' };

async function resolveSlug(db: ApiDb, id: number): Promise<string | null> {
  const rows = await db
    .select({ slug: sites.slug, projectKey: projects.key })
    .from(sites)
    .leftJoin(projects, eq(sites.project_id, projects.id))
    .where(eq(sites.id, id))
    .limit(1);
  const row = rows[0];
  return row ? contentSlug(row.slug, row.projectKey ?? '') : null;
}

function failure(error: unknown): ApiResponse {
  if (error instanceof ContentConflictError) {
    return err('content_conflict', 409, { message: error.message });
  }
  return err('validation_failed', 400, {
    message: error instanceof Error ? error.message : '内容操作失败',
  });
}

export const GET = defineIdApi({
  positive: true,
  handler: async ({ db, request }, id) => {
    const slug = await resolveSlug(db, id);
    if (!slug) return notFound();
    const url = new URL(request.url);
    if (url.searchParams.get('mode') === 'editor') {
      return ok(editorContent(db, id, slug), 200, noStore);
    }
    const revisionId = Number(url.searchParams.get('revision'));
    if (revisionId) {
      const revision = contentRevision(db, id, revisionId);
      return revision
        ? ok(parseSiteContent(JSON.parse(revision.content_json)), 200, noStore)
        : notFound();
    }
    const json = await getSiteContentJson(db, id);
    return ok(json ? parseSiteContent(JSON.parse(json)) : readSiteContentFile(slug), 200, noStore);
  },
});

export const PUT = defineIdApi({
  positive: true,
  handler: async ({ db, request }, id) => {
    const slug = await resolveSlug(db, id);
    if (!slug) return notFound();
    try {
      const body = await request.json();
      if (!Number.isSafeInteger(body.version) || body.version < 0) throw new Error('请刷新编辑器后保存草稿');
      editorContent(db, id, slug);
      saveContentDraft(db, id, validatedContentJson(body.content), body.version);
      return ok(editorContent(db, id, slug), 200, noStore);
    } catch (error) {
      return failure(error);
    }
  },
});

export const POST = defineIdApi({
  positive: true,
  handler: async ({ db, request }, id) => {
    const slug = await resolveSlug(db, id);
    if (!slug) return notFound();
    try {
      const body = await request.json();
      if (!Number.isSafeInteger(body.version) || body.version < 0) throw new Error('版本号不合法');
      if (body.action === 'publish') {
        if (!Number.isSafeInteger(body.revision_id)) throw new Error('请选择草稿版本');
        publishContentDraft(db, id, body.revision_id, body.version);
        syncPublishedContentFile(db, id, slug);
      } else if (body.action === 'restore') {
        const revision = contentRevision(db, id, body.revision_id);
        if (!revision) return notFound();
        saveContentDraft(db, id, revision.content_json, body.version, `restore:${revision.id}`);
      } else if (body.action === 'sync-file') {
        syncPublishedContentFile(db, id, slug);
      } else {
        throw new Error('操作不合法');
      }
      return ok(editorContent(db, id, slug), 200, noStore);
    } catch (error) {
      return failure(error);
    }
  },
});
