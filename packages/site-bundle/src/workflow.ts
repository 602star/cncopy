import { and, eq, siteContents, ensureContentBaseline, contentRevision, contentState,
  contentHistory, ContentConflictError, saveContentDraft, publishContentDraft, type Db } from '@cncopy/db';
import { parseSiteContent, serializeSiteContent, siteContentSchema } from './content';
import { readSiteContentFile, writeSiteContentFile } from './io';

export function editorContent(db: Db, siteId: number, slug: string) {
  const state = ensureContentBaseline(db, siteId, serializeSiteContent(readSiteContentFile(slug)));
  const draft = state.draft_revision_id ? contentRevision(db, siteId, state.draft_revision_id) : null;
  return { content: parseSiteContent(JSON.parse(draft?.content_json ?? state.content_json)),
    published: parseSiteContent(JSON.parse(state.content_json)), version: state.version,
    draftRevisionId: state.draft_revision_id, publishedRevisionId: state.published_revision_id,
    hasDraft: (draft?.content_json ?? state.content_json) !== state.content_json,
    fileSyncPending: state.file_sync_pending, history: contentHistory(db, siteId) };
}

/** 写入时严格校验；读取历史数据仍使用兼容解析。 */
export function validatedContentJson(value: unknown): string {
  return serializeSiteContent(siteContentSchema.parse(value));
}

/** 文件是已发布内容副本，失败不撤销发布；调用方可以显式重试。 */
export function syncPublishedContentFile(db: Db, siteId: number, slug: string): boolean {
  // 同进程同步文件写入不跨 await，事务防止其他写入者发布后被旧文件覆盖。
  return db.transaction((tx) => {
    const state = contentState(tx, siteId);
    if (!state) return false;
    try {
      writeSiteContentFile(slug, parseSiteContent(JSON.parse(state.content_json)));
      tx.update(siteContents).set({ file_sync_pending: false }).where(and(
        eq(siteContents.site_id, siteId), eq(siteContents.version, state.version))).run();
      return true;
    } catch {
      tx.update(siteContents).set({ file_sync_pending: true })
        .where(eq(siteContents.site_id, siteId)).run();
      return false;
    }
  }, { behavior: 'immediate' });
}


/** 摘要是站点内容的一部分；直接发布前禁止夹带未发布的站点修改。 */
export function hasOtherContentChanges(editor: ReturnType<typeof editorContent>, tag: string): boolean {
  const omit = (content: typeof editor.content) => ({ ...content, releaseSummaries: content.releaseSummaries.filter(s => s.tag !== tag) });
  return JSON.stringify(omit(editor.content)) !== JSON.stringify(omit(editor.published));
}

export function saveReleaseSummary(db: Db, siteId: number, slug: string, input: {
  tag: string; summary: string; sourceHash: string; version: number; publish: boolean;
}) {
  return db.transaction((tx) => {
    const editor = editorContent(tx, siteId, slug);
    if (editor.version !== input.version) throw new ContentConflictError();
    if (input.publish && hasOtherContentChanges(editor, input.tag)) throw new Error('站点有未发布修改，请先保存摘要草稿，再到内容管理预览并统一发布');
    const content = { ...editor.content, releaseSummaries: [
      ...editor.content.releaseSummaries.filter(s => s.tag !== input.tag),
      { tag: input.tag, summary: input.summary, sourceHash: input.sourceHash },
    ] };
    const saved = saveContentDraft(tx, siteId, validatedContentJson(content), input.version, `summary:${input.tag}`);
    if (input.publish) publishContentDraft(tx, siteId, saved.draft_revision_id!, saved.version);
    return editorContent(tx, siteId, slug);
  }, { behavior: 'immediate' });
}
