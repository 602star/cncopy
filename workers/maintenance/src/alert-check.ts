import {
  SETTINGS_KEYS,
  and,
  desc,
  eq,
  gatewayMetrics,
  gatewayNodes,
  gt,
  isNull,
  lt,
  or,
  projects,
  settings,
} from '@cncopy/db';
import type { createDb } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import {
  notifyAll,
  readNotifyConfig,
  hasAnyChannel,
  type AlertSeverity,
} from '@cncopy/services';

const logger = createLogger('alert-check');

type Db = ReturnType<typeof createDb>;

/** 同内容告警的去抖冷却：30 分钟。 */
const DEBOUNCE_MS = 30 * 60 * 1000;
const lastSentAt = new Map<string, number>();

async function readSetting(db: Db, key: string): Promise<string | null> {
  try {
    const rows = await db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, key))
      .limit(1);
    return rows[0]?.value ?? null;
  } catch {
    return null; // settings 表不存在（测试内存库）
  }
}

function isTruthy(v: string | null | undefined): boolean {
  return v === 'true' || v === '1' || v === 'on' || v === 'yes';
}

/**
 * 告警巡检任务（V3）：检测同步连续失败 / 节点失联 / 磁盘水位，
 * 命中且未去抖时通过所有已配置渠道（Webhook + 邮件 + Bark）并发发送。
 * 作为 maintenance 任务编排运行。
 */
export async function checkAlerts(db: Db): Promise<{ task: string; status: 'ok' | 'error'; message: string; count?: number }> {
  try {
    const enabled = isTruthy(await readSetting(db, SETTINGS_KEYS.ALERT_ENABLED));
    if (!enabled) return { task: 'check-alerts', status: 'ok', message: 'disabled' };

    const cfg = await readNotifyConfig(db);
    if (!hasAnyChannel(cfg)) {
      return { task: 'check-alerts', status: 'ok', message: 'no channel configured' };
    }

    const messages: string[] = [];
    let severity: AlertSeverity = 'warning';

    // 1. 同步连续失败
    const syncErrors = await db
      .select({
        key: projects.key,
        failures: projects.consecutive_failures,
        lastError: projects.last_error,
      })
      .from(projects)
      .where(and(eq(projects.sync_status, 'error'), gt(projects.consecutive_failures, 2)));
    for (const p of syncErrors) {
      messages.push(`同步异常：项目 ${p.key} 连续失败 ${p.failures} 次（${p.lastError ?? '无详情'}）`);
    }

    // 2. 节点失联（enabled 且 10 分钟无心跳，或从未心跳但已创建超 10 分钟）
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
    const offlineNodes = await db
      .select({ nodeId: gatewayNodes.node_id, name: gatewayNodes.name })
      .from(gatewayNodes)
      .where(
        and(
          eq(gatewayNodes.enabled, true),
          or(
            isNull(gatewayNodes.last_heartbeat_at),
            lt(gatewayNodes.last_heartbeat_at, tenMinAgo),
          ),
        ),
      );
    for (const n of offlineNodes) {
      messages.push(`节点失联：${n.name}（${n.nodeId}）超过 10 分钟无心跳`);
      severity = 'critical';
    }

    // 3. 磁盘水位（每个节点最近一次上报 disk_usage > 0.9）
    const recentMetrics = await db
      .select({ nodeId: gatewayMetrics.node_id, diskUsage: gatewayMetrics.disk_usage })
      .from(gatewayMetrics)
      .orderBy(desc(gatewayMetrics.reported_at))
      .limit(200);
    const latestDisk = new Map<string, number>();
    for (const m of recentMetrics) {
      if (!latestDisk.has(m.nodeId) && m.diskUsage != null) latestDisk.set(m.nodeId, m.diskUsage);
    }
    for (const [nodeId, ratio] of latestDisk) {
      if (ratio > 0.9) messages.push(`磁盘水位过高：节点 ${nodeId} 已用 ${(ratio * 100).toFixed(0)}%`);
    }

    if (messages.length === 0) {
      return { task: 'check-alerts', status: 'ok', message: 'no alerts', count: 0 };
    }

    // 去抖：同内容 30 分钟内只发一次。
    const key = messages.join('\n');
    const now = Date.now();
    const last = lastSentAt.get(key) ?? 0;
    if (now - last < DEBOUNCE_MS) {
      return { task: 'check-alerts', status: 'ok', message: 'debounced', count: 0 };
    }
    lastSentAt.set(key, now);

    const payload = { summary: 'CnCopy 平台告警', severity, messages };
    const res = await notifyAll(cfg, payload);
    logger.info('alert dispatched', { severity, ...res });

    const message = `sent ${messages.length} alert(s) -> ${res.delivered.join(',') || 'none'} delivered`;
    return { task: 'check-alerts', status: 'ok', message, count: messages.length };
  } catch (err) {
    logger.error('alert check failed', { error: String(err) });
    return { task: 'check-alerts', status: 'error', message: String(err) };
  }
}
