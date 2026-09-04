import { auditLogs } from '@cncopy/db';
import { sql } from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/audit/facets — 审计筛选的下拉选项（去重），
 * 让 action / 实体 / 操作人下拉动态生成，新增操作自动出现。
 * 返回最近 90 天内出现过的取值，避免全表扫描导致 facet 过慢。
 */
export const GET = defineApi({
  handler: async ({ db }) => {
    // created_at 为 integer(mode: 'timestamp')，存储 Unix 秒；sql 模板中需绑定秒级数值，
    // 而非 Date 对象（better-sqlite3 会拒绝 Date 绑定）。
    const cutoffSec = Math.floor(Date.now() / 1000) - 90 * 86400;

    const actions = await db
      .selectDistinct({ value: auditLogs.action })
      .from(auditLogs)
      .where(sql`${auditLogs.created_at} >= ${cutoffSec}`)
      .orderBy(auditLogs.action);

    const entityTypes = await db
      .selectDistinct({ value: auditLogs.entity_type })
      .from(auditLogs)
      .where(sql`${auditLogs.created_at} >= ${cutoffSec}`)
      .orderBy(auditLogs.entity_type);

    const actors = await db
      .selectDistinct({ value: auditLogs.actor })
      .from(auditLogs)
      .where(sql`${auditLogs.created_at} >= ${cutoffSec}`)
      .orderBy(auditLogs.actor);

    return ok({
      actions: actions.map((r) => r.value),
      entity_types: entityTypes.map((r) => r.value),
      actors: actors.map((r) => r.value),
    });
  },
});
