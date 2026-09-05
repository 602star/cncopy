import { observabilitySnapshot } from '@cncopy/observability';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/observability — admin 进程内的实时观测快照（结构化 JSON）。
 *
 * 数据来自本进程 prom-client registry（SQLite 查询/慢查询/锁竞争、大表行数、
 * DB 文件大小、HTTP 请求量、内存水位）。大表行数与文件大小由后台采样循环
 * 周期性写入 gauge，此处直接读内存，不做 DB 查询，响应稳定且快。
 */
export const GET = defineApi({
  handler: async () => {
    const snapshot = await observabilitySnapshot();
    return ok(snapshot);
  },
});
