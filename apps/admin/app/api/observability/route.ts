import { observabilitySnapshot, readServiceUsage } from '@cncopy/observability';
import { getPool } from '@/lib/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/observability — admin 进程内的实时观测快照（结构化 JSON）。
 *
 * 数据来自本进程 prom-client registry（SQLite 查询/慢查询/锁竞争、大表行数、
 * DB 文件大小、HTTP 请求量）以及 service_metrics 表（web / admin 各自的
 * 进程占用）。大表行数与文件大小由后台采样循环周期性写入 gauge，此处直接
 * 读内存，不查 DB，响应稳定且快。
 */
export const GET = defineApi({
  handler: async () => {
    // 触发可观测性装配（getPool 惰性初始化），确保冷启动首个请求就有数据。
    const pool = getPool();
    const snapshot = await observabilitySnapshot();
    return ok({ ...snapshot, services: readServiceUsage(pool) });
  },
});
