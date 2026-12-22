import { sqliteReport, analyticsReport } from '@/lib/sqlite-monitor';
import { getSystemLogSinkStats, listJobHeartbeats } from '@cncopy/db';
import { observabilitySnapshot, readContainerMemory, readServiceUsage } from '@cncopy/observability';
import { getPool } from '@/lib/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * GET /api/observability — admin 进程内的实时观测快照（结构化 JSON）。
 *
 * 显式返回 sampledAt、container(cgroup v2/v1)、heartbeats(任务心跳状态机)、
 * logSink(有界日志队列指标) 与 services(进程占用)。
 */
export const GET = defineApi({
  handler: async ({ db }) => {
    // 触发可观测性装配（getPool 惰性初始化），确保冷启动首个请求就有数据。
    const pool = getPool();
    const [snapshot, heartbeats] = await Promise.all([
      observabilitySnapshot(),
      listJobHeartbeats(db),
    ]);
    return ok({
      ...snapshot,
      sqlite: sqliteReport(),
      analytics: analyticsReport(),
      sampledAt: new Date().toISOString(),
      container: readContainerMemory(),
      heartbeats,
      logSink: getSystemLogSinkStats(),
      services: readServiceUsage(pool),
    });
  },
});
