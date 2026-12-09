import { eq } from 'drizzle-orm';
import { contentState, saveContentDraft } from './content-workflow';
import type { Db } from './client';
import { siteContents } from './schema';

/**
 * 站点中文内容的 DB 读写（V2「内容入 DB」）。
 *
 * 这里只存取「确定性序列化后的 JSON 文本」，不感知 SiteContent 结构；
 * 解析/校验由 @cncopy/site-bundle 负责，避免 @cncopy/db 反向依赖。
 */

/** 读取某站点内容 JSON 文本；无记录返回 null。 */
export async function getSiteContentJson(db: Db, siteId: number): Promise<string | null> {
  const rows = await db
    .select({ content_json: siteContents.content_json })
    .from(siteContents)
    .where(eq(siteContents.site_id, siteId))
    .limit(1);
  return rows[0]?.content_json ?? null;
}

/** 写入（upsert）某站点内容 JSON 文本。 */
export async function upsertSiteContentJson(db: Db, siteId: number, json: string): Promise<void> {
  db.transaction(tx => {
    const state = contentState(tx, siteId);
    if (state?.published_revision_id) {
      if (state.content_json !== json) saveContentDraft(tx, siteId, json, state.version, 'backfill');
      return;
    }
    tx.insert(siteContents).values({ site_id: siteId, content_json: json, updated_at: new Date() })
      .onConflictDoUpdate({ target: siteContents.site_id,
        set: { content_json: json, updated_at: new Date() } }).run();
  }, { behavior: 'immediate' });
}
