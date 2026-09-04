import { systemLogs } from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/logs/facets — 日志筛选的下拉选项（去重）。
 * 返回 levels / services，供前端动态生成下拉。
 */
export const GET = defineApi({
  handler: async ({ db }) => {
    const levels = await db
      .selectDistinct({ value: systemLogs.level })
      .from(systemLogs)
      .orderBy(systemLogs.level);

    const services = await db
      .selectDistinct({ value: systemLogs.service })
      .from(systemLogs)
      .orderBy(systemLogs.service);

    return ok({
      levels: levels.map((r) => r.value),
      services: services.map((r) => r.value),
    });
  },
});
