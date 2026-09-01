/**
 * 平台级 Maintenance Worker（独立进程，可独立部署或内嵌于 admin 作为宿主）。
 *
 * 职责：过期 Ticket 清理、Audit Log 轮转归档、过期兑换码自动禁用、
 * Gateway Metrics 清理、数据一致性检查（best-effort）。
 *
 * 每个任务为独立导出函数，接受 Drizzle 实例。runMaintenance 编排全部任务。
 * 环境变量：
 *   MAINTENANCE_AUDIT_RETENTION_DAYS  — 审计日志保留天数（默认 90）
 *   MAINTENANCE_METRICS_RETENTION_DAYS — 网关指标保留天数（默认 7）
 *   MAINTENANCE_INTERVAL_MS            — 维护周期毫秒（默认 300000 = 5 分钟）
 *   MAINTENANCE_LOG_RETENTION_DAYS     — 系统运行日志保留天数（默认 7）
 */

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  createDb,
  auditLogs,
  downloadTickets,
  redeemCodes,
  gatewayMetrics,
  releases,
  releaseAssets,
  downloadSessions,
  eq,
  and,
  desc,
  sql,
  writeSystemLog,
  pruneSystemLogs,
} from '@cncopy/db';
import { TicketStatus, createLogger } from '@cncopy/shared';
import { checkAlerts } from './alert-check';

const logger = createLogger('maintenance');

// ---- 环境变量 ----

function envNumber(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function auditRetentionDays(): number {
  return envNumber('MAINTENANCE_AUDIT_RETENTION_DAYS', 90);
}

export function metricsRetentionDays(): number {
  return envNumber('MAINTENANCE_METRICS_RETENTION_DAYS', 7);
}

export function maintenanceIntervalMs(): number {
  return envNumber('MAINTENANCE_INTERVAL_MS', 300_000);
}

export function logRetentionDays(): number {
  return envNumber('MAINTENANCE_LOG_RETENTION_DAYS', 7);
}

// ---- 辅助 ----

type Db = ReturnType<typeof createDb>;

function nowUnix(): number {
  return Math.floor(Date.now() / 1000);
}

function daysAgoUnix(days: number): number {
  return nowUnix() - days * 86400;
}

function resolveDataRoot(): string {
  // 与 backup.ts 保持一致：data/ 目录在仓库根
  const candidates = [
    path.join(process.cwd(), '..', '..', 'data'),
    path.join(process.cwd(), '..', 'data'),
    path.join(process.cwd(), 'data'),
  ];
  for (const c of candidates) {
    try {
      if (existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return path.join(process.cwd(), '..', '..', 'data');
}

export interface MaintenanceResult {
  task: string;
  status: 'ok' | 'error';
  message: string;
  count?: number;
}

// ---- 任务 1：过期 Ticket 清理 ----

/**
 * 将 expires_at < now 且 status = 'ACTIVE' 的 download_tickets
 * 标记为 EXPIRED。
 */
export async function expireTickets(db: Db): Promise<MaintenanceResult> {
  try {
    const cutoff = nowUnix();
    const result = await db
      .update(downloadTickets)
      .set({ status: TicketStatus.EXPIRED })
      .where(
        and(
          eq(downloadTickets.status, TicketStatus.ACTIVE),
          sql`${downloadTickets.expires_at} < ${cutoff}`,
        ),
      );

    const count = result.changes ?? 0;
    logger.info('expired tickets', { count, cutoff });
    return { task: 'expire-tickets', status: 'ok', message: `Expired ${count} ticket(s)`, count };
  } catch (err) {
    logger.error('expire tickets failed', { error: String(err) });
    return { task: 'expire-tickets', status: 'error', message: String(err) };
  }
}

// ---- 任务 2：Audit Log 轮转归档 ----

/**
 * 将 created_at < N 天前的 audit_logs 归档到 data/audit-archive/YYYY-MM-DD.json，
 * 然后从主表删除。
 */
export async function rotateAuditLogs(db: Db): Promise<MaintenanceResult> {
  try {
    const days = auditRetentionDays();
    const cutoff = daysAgoUnix(days);

    // 查询待归档记录
    const rows = await db
      .select()
      .from(auditLogs)
      .where(sql`${auditLogs.created_at} < ${cutoff}`)
      .orderBy(desc(auditLogs.created_at));

    if (rows.length === 0) {
      return { task: 'rotate-audit-logs', status: 'ok', message: 'No audit logs to rotate', count: 0 };
    }

    // 归档到文件。文件名带批次时间戳,避免多 admin 实例并发时互相覆盖;
    // 写入后再删除源记录,删除失败下次会重新归档(文件名不同,不丢数据)。
    const archiveDir = path.join(resolveDataRoot(), 'audit-archive');
    mkdirSync(archiveDir, { recursive: true });

    const batch = new Date().toISOString().replace(/[:.]/g, '-');
    const archivePath = path.join(archiveDir, `audit-${batch}.json`);
    writeFileSync(archivePath, JSON.stringify(rows, null, 2), 'utf-8');

    // 删除已归档记录
    const result = await db
      .delete(auditLogs)
      .where(sql`${auditLogs.created_at} < ${cutoff}`);

    const deleted = result.changes ?? 0;
    logger.info('rotated audit logs', { archived: rows.length, deleted, archivePath, cutoff });
    return {
      task: 'rotate-audit-logs',
      status: 'ok',
      message: `Archived ${rows.length} row(s) to ${archivePath}, deleted ${deleted}`,
      count: rows.length,
    };
  } catch (err) {
    logger.error('rotate audit logs failed', { error: String(err) });
    return { task: 'rotate-audit-logs', status: 'error', message: String(err) };
  }
}

// ---- 任务 3：过期兑换码自动禁用 ----

/**
 * 将 expires_at < now 且 enabled = 1 的 redeem_codes 自动禁用。
 */
export async function disableExpiredCodes(db: Db): Promise<MaintenanceResult> {
  try {
    const cutoff = nowUnix();
    const result = await db
      .update(redeemCodes)
      .set({ enabled: false })
      .where(
        and(
          eq(redeemCodes.enabled, true),
          sql`${redeemCodes.expires_at} < ${cutoff}`,
        ),
      );

    const count = result.changes ?? 0;
    logger.info('disabled expired redeem codes', { count, cutoff });
    return { task: 'disable-expired-codes', status: 'ok', message: `Disabled ${count} expired code(s)`, count };
  } catch (err) {
    logger.error('disable expired codes failed', { error: String(err) });
    return { task: 'disable-expired-codes', status: 'error', message: String(err) };
  }
}

// ---- 任务 4：Gateway Metrics 清理 ----

/**
 * 删除 reported_at < N 天前的 gateway_metrics。
 */
export async function cleanMetrics(db: Db): Promise<MaintenanceResult> {
  try {
    const days = metricsRetentionDays();
    const cutoff = daysAgoUnix(days);

    const result = await db
      .delete(gatewayMetrics)
      .where(sql`${gatewayMetrics.reported_at} < ${cutoff}`);

    const count = result.changes ?? 0;
    logger.info('cleaned gateway metrics', { count, cutoff, retentionDays: days });
    return { task: 'clean-metrics', status: 'ok', message: `Cleaned ${count} metric(s) older than ${days} days`, count };
  } catch (err) {
    logger.error('clean metrics failed', { error: String(err) });
    return { task: 'clean-metrics', status: 'error', message: String(err) };
  }
}

// ---- 任务 5：数据一致性检查（best-effort） ----
/**
 * 校验 release_assets.project_id 与 releases.project_id 一致，
 * 以及 download_sessions.asset_id 存在对应的 release_asset。
 * 仅记录日志，不自动修复。
 */
export async function checkConsistency(db: Db): Promise<MaintenanceResult> {
  try {
    const issues: string[] = [];

    // 检查 release_assets.project_id 与 releases.project_id 是否一致
    const mismatched = await db
      .select({
        assetId: releaseAssets.id,
        assetProjectId: releaseAssets.project_id,
        releaseProjectId: releases.project_id,
      })
      .from(releaseAssets)
      .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
      .where(sql`release_assets.project_id != releases.project_id`);

    if (mismatched.length > 0) {
      issues.push(`${mismatched.length} release_asset(s) with mismatched project_id`);
      logger.warn('release_asset project_id mismatch', { count: mismatched.length, ids: mismatched.map((r) => r.assetId) });
    }

    // 检查 download_sessions.asset_id 是否存在
    const orphanSessions = await db
      .select({ sessionId: downloadSessions.id, assetId: downloadSessions.asset_id })
      .from(downloadSessions)
      .leftJoin(releaseAssets, eq(downloadSessions.asset_id, releaseAssets.id))
      .where(sql`release_assets.id IS NULL`)
      .limit(100);

    if (orphanSessions.length > 0) {
      issues.push(`${orphanSessions.length}+ download_sessions(s) referencing missing asset`);
      logger.warn('download_sessions orphan asset', { count: orphanSessions.length });
    }

    const message = issues.length > 0 ? issues.join('; ') : 'All consistency checks passed';
    return { task: 'check-consistency', status: 'ok', message, count: issues.length };
  } catch (err) {
    logger.error('consistency check failed', { error: String(err) });
    return { task: 'check-consistency', status: 'error', message: String(err) };
  }
}

// ---- 任务 6：系统运行日志清理 ----

/**
 * 删除 created_at < N 天前的 system_logs，防止日志表无限膨胀。
 */
export async function pruneLogs(db: Db): Promise<MaintenanceResult> {
  try {
    const days = logRetentionDays();
    const count = await pruneSystemLogs(db, days);
    logger.info('pruned system logs', { count, retentionDays: days });
    return { task: 'prune-system-logs', status: 'ok', message: `Pruned ${count} log(s) older than ${days} days`, count };
  } catch (err) {
    logger.error('prune system logs failed', { error: String(err) });
    return { task: 'prune-system-logs', status: 'error', message: String(err) };
  }
}

// ---- 编排 ----

export interface MaintenanceReport {
  durationMs: number;
  results: MaintenanceResult[];
}

/**
 * 运行全部维护任务。
 */
export async function runMaintenance(db: Db): Promise<MaintenanceReport> {
  const started = Date.now();
  logger.info('maintenance cycle started');

  const results: MaintenanceResult[] = [];

  // 任务按依赖顺序执行（每个任务独立，互不依赖）
  const tasks: Array<[string, (db: Db) => Promise<MaintenanceResult>]> = [
    ['expire-tickets', expireTickets],
    ['rotate-audit-logs', rotateAuditLogs],
    ['disable-expired-codes', disableExpiredCodes],
    ['clean-metrics', cleanMetrics],
    ['check-consistency', checkConsistency],
    ['check-alerts', checkAlerts],
    ['prune-system-logs', pruneLogs],
  ];

  for (const [name, fn] of tasks) {
    const result = await fn(db);
    results.push(result);
    if (result.status === 'error') {
      logger.warn(`maintenance task failed: ${name}`, { error: result.message });
    }
  }

  const durationMs = Date.now() - started;
  const failedCount = results.filter((r) => r.status === 'error').length;

  // 落库运行日志（G8）：维护周期汇总。
  await writeSystemLog(db, {
    service: 'maintenance',
    level: failedCount > 0 ? 'warn' : 'info',
    message: 'maintenance cycle completed',
    context: { duration_ms: durationMs, task_count: results.length, failed: failedCount },
  });

  logger.info('maintenance cycle completed', { durationMs, taskCount: results.length });
  return { durationMs, results };
}
