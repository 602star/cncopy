import { and, desc, eq } from 'drizzle-orm';
import type { Db } from './client';
import { auditLogs, siteContents, siteContentRevisions } from './schema';

export class ContentConflictError extends Error {
  constructor() { super('内容已被其他操作修改，请保留当前编辑并重新加载后合并'); }
}

export function contentState(db: Db, siteId: number) {
  return db.select().from(siteContents).where(eq(siteContents.site_id, siteId)).get();
}

export function contentRevision(db: Db, siteId: number, id: number) {
  return db.select().from(siteContentRevisions)
    .where(and(eq(siteContentRevisions.site_id, siteId), eq(siteContentRevisions.id, id))).get();
}

export function contentHistory(db: Db, siteId: number) {
  return db.select({ id: siteContentRevisions.id, source: siteContentRevisions.source,
    created_at: siteContentRevisions.created_at, published_at: siteContentRevisions.published_at })
    .from(siteContentRevisions).where(eq(siteContentRevisions.site_id, siteId))
    .orderBy(desc(siteContentRevisions.id)).limit(50).all();
}

/** 首次进入编辑器时，为旧的正式内容建立基线。调用方传入文件回退内容。 */
export function ensureContentBaseline(db: Db, siteId: number, fallback: string) {
  return db.transaction((tx) => {
    let row = contentState(tx, siteId);
    if (row?.published_revision_id) return row;
    const json = row?.content_json ?? fallback;
    const revision = tx.insert(siteContentRevisions).values({ site_id: siteId,
      content_json: json, source: 'baseline', published_at: new Date() }).returning().get()!;
    if (row) {
      tx.update(siteContents).set({ published_revision_id: revision.id,
        draft_revision_id: revision.id }).where(eq(siteContents.site_id, siteId)).run();
    } else {
      tx.insert(siteContents).values({ site_id: siteId, content_json: json,
        published_revision_id: revision.id, draft_revision_id: revision.id }).run();
    }
    row = contentState(tx, siteId);
    return row!;
  }, { behavior: 'immediate' });
}

export function saveContentDraft(db: Db, siteId: number, json: string, version: number,
  source = 'edit') {
  return db.transaction((tx) => {
    const row = contentState(tx, siteId);
    if (!row || row.version !== version) throw new ContentConflictError();
    const revision = tx.insert(siteContentRevisions).values({ site_id: siteId,
      content_json: json, source }).returning().get()!;
    tx.update(siteContents).set({ draft_revision_id: revision.id, version: version + 1,
      updated_at: new Date() }).where(eq(siteContents.site_id, siteId)).run();
    tx.insert(auditLogs).values({ actor: 'admin', action: 'site.content.draft',
      entity_type: 'site', entity_id: siteId, before: { revision_id: row.draft_revision_id },
      after: { revision_id: revision.id, source } }).run();
    return contentState(tx, siteId)!;
  }, { behavior: 'immediate' });
}

export function publishContentDraft(db: Db, siteId: number, revisionId: number, version: number) {
  return db.transaction((tx) => {
    const row = contentState(tx, siteId);
    if (!row || row.version !== version || row.draft_revision_id !== revisionId) {
      throw new ContentConflictError();
    }
    const revision = contentRevision(tx, siteId, revisionId);
    if (!revision) throw new Error('内容版本不存在');
    if (row.published_revision_id === revisionId) return row;
    tx.update(siteContents).set({ content_json: revision.content_json,
      published_revision_id: revisionId, version: version + 1, file_sync_pending: true,
      updated_at: new Date() }).where(eq(siteContents.site_id, siteId)).run();
    tx.update(siteContentRevisions).set({ published_at: new Date() })
      .where(eq(siteContentRevisions.id, revisionId)).run();
    tx.insert(auditLogs).values({ actor: 'admin', action: 'site.content.publish',
      entity_type: 'site', entity_id: siteId, before: { revision_id: row.published_revision_id },
      after: { revision_id: revisionId } }).run();
    return contentState(tx, siteId)!;
  }, { behavior: 'immediate' });
}
