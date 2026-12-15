import { createHash } from 'node:crypto';
import { eq, sites, releases, projects, ContentConflictError } from '@cncopy/db';
import { contentSlug, editorContent, hasOtherContentChanges, saveReleaseSummary, syncPublishedContentFile } from '@cncopy/site-bundle';
import { z } from 'zod';
import { defineIdApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';
const sourceHash = (body: string | null) => createHash('sha256').update(body ?? '').digest('hex');
export const GET = defineIdApi({ positive: true, handler: ({ db }, id) => {
  const release = db.select().from(releases).where(eq(releases.id, id)).get();
  if (!release) return err('not_found', 404);
  const project = db.select().from(projects).where(eq(projects.id, release.project_id)).get()!;
  const hash = sourceHash(release.body);
  const targets = db.select().from(sites).where(eq(sites.project_id, release.project_id)).all().map(site => {
    const editor = editorContent(db, site.id, contentSlug(site.slug, project.key));
    const draft = editor.content.releaseSummaries.find(s => s.tag === release.tag);
    const published = editor.published.releaseSummaries.find(s => s.tag === release.tag);
    return { id: site.id, domain: site.domain, project_id: site.project_id, name_zh: site.name_zh,
      slug: site.slug, brand_name: site.brand_name, version: editor.version, hasDraft: hasOtherContentChanges(editor, release.tag),
      draftRevisionId: editor.draftRevisionId, draft: draft?.summary ?? '', published: published?.summary ?? '', sourceHash: draft?.sourceHash ?? hash,
      outdated: !!draft?.sourceHash && draft.sourceHash !== hash };
  });
  return ok({ sites: targets });
} });
export const PUT = defineIdApi({ positive: true, body: z.object({
  siteId: z.number().int().positive(), version: z.number().int().nonnegative(),
  summary: z.string().trim().min(1).max(2000), sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  publish: z.boolean().default(false),
}), handler: ({ db }, id, body) => {
  const release = db.select().from(releases).where(eq(releases.id, id)).get();
  const site = db.select().from(sites).where(eq(sites.id, body.siteId)).get();
  if (!release || !site || site.project_id !== release.project_id) return err('not_found', 404);
  const project = db.select().from(projects).where(eq(projects.id, site.project_id)).get()!;
  const slug = contentSlug(site.slug, project.key);
  try {
    const result = saveReleaseSummary(db, site.id, slug, { ...body, tag: release.tag });
    const fileSynced = !body.publish || syncPublishedContentFile(db, site.id, slug);
    return ok({ version: result.version, fileSynced });
  } catch (error) {
    return err(error instanceof ContentConflictError ? 'content_conflict' : 'unpublished_changes', 409,
      { message: error instanceof Error ? error.message : '保存失败' });
  }
} });
