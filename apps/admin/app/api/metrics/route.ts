import { createDb } from '@cncopy/db';
import { backupHealth } from '@cncopy/maintenance';
import { metricsText } from '@cncopy/observability';
import { getPool } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/metrics — Prometheus 文本指标。
 *
 * 鉴权策略：纯网络隔离（compose 内网 + nginx 不对外暴露本路径）。
 * 生产由反向代理限制来源；本路由本身不返回敏感数据（仅聚合计数与水位）。
 */
export async function GET(): Promise<Response> {
  // 触发可观测性装配（getPool 惰性初始化），确保冷启动首抓也能拿到进程默认指标。
  const db = createDb(getPool());
  let backup = '';
  try {
    const health = backupHealth(db);
    for (const [state, flag] of Object.entries(health)) {
      backup += `cncopy_full_backup_problem{state="${state}"} ${Number(flag)}\n`;
    }
  } catch {
    backup = 'cncopy_full_backup_problem{state="unavailable"} 1\n';
  }
  const recovered =
    getPool().prepare('SELECT total FROM quota_recoveries WHERE id=1').pluck().get() ?? 0;
  backup += `cncopy_ticket_recovered_total ${recovered}\n`;
  return new Response((await metricsText()) + '\n' + backup, {
    headers: {
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
