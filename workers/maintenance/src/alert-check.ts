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
  obsAlertStates,
  or,
  projects,
  redeemBatches,
  redeemCodes,
  settings,
  sql,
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

const ALERT_FINGERPRINT = 'platform-alert-bundle';

async function loadAlertState(db: Db) {
  try {
    const rows = await db
      .select()
      .from(obsAlertStates)
      .where(eq(obsAlertStates.fingerprint, ALERT_FINGERPRINT))
      .limit(1);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

async function saveAlertState(
  db: Db,
  values: {
    status: 'firing' | 'resolved';
    severity: string;
    summary: string;
    messages: string[];
    firstFiredAt: Date;
    lastFiredAt: Date;
    lastNotifiedAt: Date | null;
    resolvedAt: Date | null;
    dedupeCount: number;
  },
): Promise<void> {
  const now = new Date();
  try {
    await db
      .insert(obsAlertStates)
      .values({
        fingerprint: ALERT_FINGERPRINT,
        status: values.status,
        severity: values.severity,
        summary: values.summary,
        messages_json: JSON.stringify(values.messages),
        first_fired_at: values.firstFiredAt,
        last_fired_at: values.lastFiredAt,
        last_notified_at: values.lastNotifiedAt,
        resolved_at: values.resolvedAt,
        dedupe_count: values.dedupeCount,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: obsAlertStates.fingerprint,
        set: {
          status: values.status,
          severity: values.severity,
          summary: values.summary,
          messages_json: JSON.stringify(values.messages),
          last_fired_at: values.lastFiredAt,
          last_notified_at: values.lastNotifiedAt,
          resolved_at: values.resolvedAt,
          dedupe_count: values.dedupeCount,
          updated_at: now,
        },
      });
  } catch {
    // 兼容未建 obs_alert_states 表的内存测试库
  }
}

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

    // 4. 兑换码批次库存低水位提醒（批量 >= 10 枚且剩余可用码 < 10%）
    const nowSec = Math.floor(Date.now() / 1000);
    const batchStocks = await db
      .select({
        id: redeemBatches.id,
        name: redeemBatches.name,
        channel: redeemBatches.sales_channel,
        quantity: redeemBatches.quantity,
        available: sql<number>`COALESCE(SUM(CASE WHEN ${redeemCodes.enabled} = 1 AND (${redeemCodes.expires_at} IS NULL OR ${redeemCodes.expires_at} > ${nowSec}) AND (${redeemCodes.max_uses} IS NULL OR ${redeemCodes.used_count} < ${redeemCodes.max_uses}) THEN 1 ELSE 0 END), 0)`,
      })
      .from(redeemBatches)
      .leftJoin(redeemCodes, eq(redeemCodes.batch_id, redeemBatches.id))
      .groupBy(redeemBatches.id);
    for (const b of batchStocks) {
      if (b.quantity >= 10) {
        const avail = Number(b.available) || 0;
        if (avail / b.quantity < 0.1) {
          const ch = b.channel ? `（渠道 ${b.channel}）` : '';
          messages.push(`兑换码库存不足：批次「${b.name}」${ch}仅剩 ${avail}/${b.quantity} 枚，请及时补货`);
        }
      }
    }

    const existingState = await loadAlertState(db);
    const nowDate = new Date();
    const now = nowDate.getTime();
    const DEBOUNCE_MS = 30 * 60 * 1000;

    if (messages.length === 0) {
      // 恢复通知闭环：此前处于 firing 状态且当前异常已全部清空 → 发恢复通知
      // 继承原触发告警的严重级别（critical/warning），确保原订阅渠道（如 minSeverity=warning/critical）
      // 均能收到对应的恢复通知，避免传非枚举值被 meetsMinSeverity 静默跳过。
      if (existingState && existingState.status === 'firing') {
        const recoverySeverity: AlertSeverity =
          existingState.severity === 'critical' ? 'critical' : 'warning';
        const recoveryPayload = {
          summary: 'CnCopy 平台告警已恢复',
          severity: recoverySeverity,
          messages: ['此前触发的平台告警项已全部恢复正常。'],
        };
        const res = await notifyAll(cfg, recoveryPayload);
        await saveAlertState(db, {
          status: 'resolved',
          severity: 'info',
          summary: recoveryPayload.summary,
          messages: [],
          firstFiredAt: existingState.first_fired_at,
          lastFiredAt: existingState.last_fired_at,
          lastNotifiedAt: nowDate,
          resolvedAt: nowDate,
          dedupeCount: existingState.dedupe_count,
        });
        logger.info('alert recovery dispatched', { ...res });
        return { task: 'check-alerts', status: 'ok', message: 'recovered & notified', count: 0 };
      }
      return { task: 'check-alerts', status: 'ok', message: 'no alerts', count: 0 };
    }

    // 持久化去抖：同状态 30 分钟内只发一次（重启容器不丢状态）。
    const prevNotifiedMs = existingState?.last_notified_at?.getTime() ?? 0;
    const sameActive =
      existingState?.status === 'firing' &&
      existingState.messages_json === JSON.stringify(messages) &&
      now - prevNotifiedMs < DEBOUNCE_MS;

    if (sameActive) {
      await saveAlertState(db, {
        status: 'firing',
        severity,
        summary: 'CnCopy 平台告警',
        messages,
        firstFiredAt: existingState.first_fired_at,
        lastFiredAt: nowDate,
        lastNotifiedAt: existingState.last_notified_at,
        resolvedAt: null,
        dedupeCount: (existingState.dedupe_count ?? 1) + 1,
      });
      return { task: 'check-alerts', status: 'ok', message: 'debounced', count: 0 };
    }

    const payload = { summary: 'CnCopy 平台告警', severity, messages };
    const res = await notifyAll(cfg, payload);
    await saveAlertState(db, {
      status: 'firing',
      severity,
      summary: payload.summary,
      messages,
      firstFiredAt:
        existingState?.status === 'firing' ? existingState.first_fired_at : nowDate,
      lastFiredAt: nowDate,
      lastNotifiedAt: nowDate,
      resolvedAt: null,
      dedupeCount: existingState?.status === 'firing' ? (existingState.dedupe_count ?? 1) + 1 : 1,
    });
    logger.info('alert dispatched', { severity, ...res });

    const message = `sent ${messages.length} alert(s) -> ${res.delivered.join(',') || 'none'} delivered`;
    return { task: 'check-alerts', status: 'ok', message, count: messages.length };
  } catch (err) {
    logger.error('alert check failed', { error: String(err) });
    return { task: 'check-alerts', status: 'error', message: String(err) };
  }
}
