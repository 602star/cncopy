import type Database from 'better-sqlite3';

/**
 * Release 全文检索（FTS5 + trigram tokenizer）。
 *
 * 为什么用 trigram 而非默认 unicode61：
 *   - unicode61 会把连续 CJK 字符当单个 token，中文子串检索几乎失效；
 *   - trigram 按「任意 3 字符序列」建索引，对中英文子串匹配都有效。
 *
 * 为什么保留 LIKE 回退：
 *   - trigram 无法匹配 <3 个字符的查询（中文 1~2 字、英文 1~2 字母）；
 *   - 这类短查询退回 `LIKE '%q%'`，与既有行为一致。
 *
 * 数据同步策略：FTS5 采用 external content（content='releases'）+ 触发器，
 * 表一旦创建，releases 的增删改自动维护索引，无需在同步流程里手工写 FTS。
 * `ensureReleaseFts` 幂等：首次调用建表 + 建触发器 + 一次性回填存量数据。
 */

const FTS_TABLE = 'releases_fts';

const DDL = `
CREATE VIRTUAL TABLE IF NOT EXISTS ${FTS_TABLE} USING fts5(
  project_id UNINDEXED,
  tag,
  name,
  body,
  content='releases',
  content_rowid='id',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS releases_fts_ai AFTER INSERT ON releases BEGIN
  INSERT INTO ${FTS_TABLE}(rowid, project_id, tag, name, body)
  VALUES (new.id, new.project_id, coalesce(new.tag,''), coalesce(new.name,''), coalesce(new.body,''));
END;

CREATE TRIGGER IF NOT EXISTS releases_fts_ad AFTER DELETE ON releases BEGIN
  INSERT INTO ${FTS_TABLE}(${FTS_TABLE}, rowid, project_id, tag, name, body)
  VALUES ('delete', old.id, old.project_id, coalesce(old.tag,''), coalesce(old.name,''), coalesce(old.body,''));
END;

CREATE TRIGGER IF NOT EXISTS releases_fts_au AFTER UPDATE ON releases BEGIN
  INSERT INTO ${FTS_TABLE}(${FTS_TABLE}, rowid, project_id, tag, name, body)
  VALUES ('delete', old.id, old.project_id, coalesce(old.tag,''), coalesce(old.name,''), coalesce(old.body,''));
  INSERT INTO ${FTS_TABLE}(rowid, project_id, tag, name, body)
  VALUES (new.id, new.project_id, coalesce(new.tag,''), coalesce(new.name,''), coalesce(new.body,''));
END;
`;

const ftsInitialized = new WeakSet<Database.Database>();

/** 建表 + 触发器 + 一次性回填（按连接记忆化，避免每次搜索执行 DDL 抢写锁和全表 count）。 */
export function ensureReleaseFts(db: Database.Database): void {
  if (ftsInitialized.has(db)) return;
  db.exec(DDL);

  // 一次性回填：仅当索引为空且源表非空时执行（幂等，避免重复插入）。
  const ftsCount = (db.prepare(`SELECT count(*) AS c FROM ${FTS_TABLE}`).get() as { c: number }).c;
  if (ftsCount === 0) {
    const relCount = (db.prepare('SELECT count(*) AS c FROM releases').get() as { c: number }).c;
    if (relCount > 0) {
      db.exec(
        `INSERT INTO ${FTS_TABLE}(rowid, project_id, tag, name, body)
         SELECT id, project_id, coalesce(tag,''), coalesce(name,''), coalesce(body,'') FROM releases`,
      );
    }
  }
  ftsInitialized.add(db);
}

/** 清洗查询为 trigram 可安全执行的「带引号子串」；引号/空白外的特殊字符被当作字面量。 */
function toFtsMatch(query: string): string {
  // 去掉双引号（会破坏 quoted string），折叠空白，避免 FTS5 语法错误。
  const cleaned = query.replace(/"/g, ' ').replace(/\s+/g, ' ').trim();
  return `"${cleaned}"`;
}

/** 查询字符数（按 Unicode code point，与 trigram 的最小 3 字符阈值一致）。 */
function charLength(s: string): number {
  return Array.from(s).length;
}

export interface FtsReleaseHit {
  id: number;
}

/**
 * 用 FTS5 检索 releases（name/tag/body），返回按相关度排序的 release id。
 * 返回 null 表示该查询不适用 FTS（短于 3 字符），调用方应回退 LIKE。
 */
export function searchReleasesByFts(
  db: Database.Database,
  projectId: number,
  query: string,
  limit: number,
): FtsReleaseHit[] | null {
  ensureReleaseFts(db);

  const q = query.trim();
  if (charLength(q) < 3) return null;

  const match = toFtsMatch(q);
  if (match === '""') return null;

  try {
    const rows = db
      .prepare(
        `SELECT rowid AS id
         FROM ${FTS_TABLE}
         WHERE ${FTS_TABLE} MATCH ? AND project_id = ?
         ORDER BY rank
         LIMIT ?`,
      )
      .all(match, projectId, limit) as { id: number }[];
    return rows.map((r) => ({ id: r.id }));
  } catch {
    // FTS 查询异常（罕见的边界 token），退回 LIKE 由调用方兜底。
    return null;
  }
}
