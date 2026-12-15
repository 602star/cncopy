import { recoverQuota } from './quota-recovery';
/**
 * 平台级 Maintenance Worker（独立进程，可独立部署或内嵌于 admin 作为宿主）。
 *
 * 职责：定时数据库快照备份、过期 Ticket 清理、Audit Log 轮转归档、
 * 过期兑换码自动禁用、Gateway Metrics 清理、数据一致性检查（best-effort）。
 *
 * 每个任务为独立导出函数，接受 Drizzle 实例。runMaintenance 编排全部任务。
 * 环境变量：
 *   MAINTENANCE_AUDIT_RETENTION_DAYS  — 审计日志保留天数（默认 90）
 *   MAINTENANCE_METRICS_RETENTION_DAYS — 网关指标保留天数（默认 7）
 *   MAINTENANCE_INTERVAL_MS            — 维护周期毫秒（默认 300000 = 5 分钟）
 *   MAINTENANCE_LOG_RETENTION_DAYS     — 系统运行日志保留天数（默认 7）
 */

import { writeFileSync, mkdirSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  publishScheduled,auditLogs,
  downloadTickets,
  redeemCodes,
  gatewayMetrics,
  releases,
  releaseAssets,
  downloadSessions,
  adminSessions,
  eq,
  and,
  desc,
  sql,
  writeSystemLog,
  pruneSystemLogs,
  pruneLoginLogs,
  recordJobStart,
  recordJobFinish,
  snapshotDbTo,
  resolveDbFile,
  settings as settingsTable,
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
} from '@cncopy/db';
import type { Db } from '@cncopy/db';
import { TicketStatus, createLogger } from '@cncopy/shared';
import { sendDailyReport, checkPanLinks, deliverUpdates } from '@cncopy/services';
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

/**
 * 下载事件 / 下载会话留存天数。优先读 settings 表（前端可调），
 * env 兜底，缺省 90 天。settings 表不存在（测试内存库）时回退默认。
 */
async function readRetentionSetting(db: Db, key: string, fallback: number): Promise<number> {
  try {
    const rows = await db
      .select({ value: settingsTable.value })
      .from(settingsTable)
      .where(eq(settingsTable.key, key))
      .limit(1);
    const raw = rows[0]?.value;
    if (raw === undefined || raw === null || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

export async function downloadEventRetentionDays(db: Db): Promise<number> {
  const env = envNumber('MAINTENANCE_EVENT_RETENTION_DAYS', 90);
  const fromSetting = await readRetentionSetting(db, SETTINGS_KEYS.DOWNLOAD_EVENT_RETENTION_DAYS, env);
  return fromSetting;
}

export async function downloadSessionRetentionDays(db: Db): Promise<number> {
  const env = envNumber('MAINTENANCE_SESSION_RETENTION_DAYS', 90);
  const fromSetting = await readRetentionSetting(db, SETTINGS_KEYS.DOWNLOAD_SESSION_RETENTION_DAYS, env);
  return fromSetting;
}

// ---- 定时备份（消费 settings 的 backup.* 键，V2 补齐）----

/** 自动备份快照文件名前缀。与手动「立即备份」的 cncopy- 前缀同目录共存，便于运维统一识别。 */
export const AUTO_BACKUP_PREFIX = 'cncopy-auto-';

/**
 * 读取备份设置：settings 表优先，缺失/非法回退 DEFAULT_SETTINGS。
 * settings 表不存在时（测试内存库）直接回退默认，不拖垮其它任务。
 */
export async function readBackupSettings(db: Db): Promise<{
  enabled: boolean;
  intervalHours: number;
  retentionDays: number;
}> {
  const read = async (key: string): Promise<string | null> => {
    try {
      const rows = await db
        .select({ value: settingsTable.value })
        .from(settingsTable)
        .where(eq(settingsTable.key, key))
        .limit(1);
      return rows[0]?.value ?? null;
    } catch {
      return null;
    }
  };
  const parsePositive = async (key: string, fallback: number): Promise<number> => {
    const raw = await read(key);
    if (raw === null || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const enabledRaw = await read(SETTINGS_KEYS.BACKUP_ENABLED);
  const enabled = enabledRaw === null
    ? DEFAULT_SETTINGS[SETTINGS_KEYS.BACKUP_ENABLED] === 'true'
    : ['true', '1', 'yes', 'on'].includes(enabledRaw.trim().toLowerCase());
  return {
    enabled,
    intervalHours: await parsePositive(SETTINGS_KEYS.BACKUP_INTERVAL_HOURS, 24),
    retentionDays: await parsePositive(SETTINGS_KEYS.BACKUP_RETENTION_DAYS, 14),
  };
}

/** 快照目录：与 admin /api/backup 一致，位于控制库同目录的 backups/ 下。 */
export function backupsDir(): string {
  return path.join(path.dirname(resolveDbFile()), 'backups');
}

/**
 * 删除保留窗口外的自动备份快照（按文件 mtime 早于 cutoff 判断）。
 * 只处理 AUTO_BACKUP_PREFIX 前缀的文件，不动手动快照与导入快照。
 */
export function pruneAutoBackups(dir: string, retentionDays: number, now = new Date()): number {
  if (!existsSync(dir)) return 0;
  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(AUTO_BACKUP_PREFIX) || !name.endsWith('.db')) continue;
    const full = path.join(dir, name);
    try {
      if (statSync(full).mtimeMs < cutoffMs) {
        rmSync(full, { force: true });
        removed += 1;
      }
    } catch {
      // 单文件失败不阻塞清理其它快照。
    }
  }
  return removed;
}

/** 按文件名解析自动快照时间（cncopy-auto-<ISO>.db）。 */
function parseAutoBackupTime(name: string): number | null {
  const raw = name.slice(AUTO_BACKUP_PREFIX.length, -'.db'.length);
  const t = Date.parse(raw.replace(/-/g, (m, i: number) => (i > 9 ? ':' : m)));
  return Number.isFinite(t) ? t : null;
}

// ---- 辅助 ----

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
      if (existsSync(/*turbopackIgnore: true*/ c)) return c;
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

/** 领取重放记录保留 24 小时；下载尝试与下载会话使用相同留存窗口。 */
export async function pruneDownloadRecovery(db: Db): Promise<MaintenanceResult> {
  try {
    const now = nowUnix();
    // 为仅运行常规维护的旧部署保留兜底。
    const charges = recoverQuota(db) + db.run(sql`DELETE FROM download_request_charges WHERE request_hash IN
      (SELECT request_hash FROM download_request_charges WHERE pending=0 AND expires_at<=${now} LIMIT 50000)`).changes;
    const replays = db.run(sql`DELETE FROM ticket_issue_replays WHERE key_hash IN
      (SELECT key_hash FROM ticket_issue_replays WHERE expires_at < ${now} LIMIT 1000)`);
    const retention = await downloadSessionRetentionDays(db);
    const attempts = db.run(sql`DELETE FROM download_attempts WHERE id IN
      (SELECT id FROM download_attempts WHERE updated_at < ${now - retention * 86400} LIMIT 1000)`);
    const eventRetention = await downloadEventRetentionDays(db);
    const visits = db.run(sql`DELETE FROM conversion_visits WHERE id IN
      (SELECT id FROM conversion_visits WHERE viewed_at < ${now - Math.max(retention, eventRetention) * 86400} LIMIT 1000)`);
    const count = charges + replays.changes + attempts.changes + visits.changes;
    return { task: 'prune-download-recovery', status: 'ok', message: `Pruned ${count} row(s)`, count };
  } catch (error) {
    return { task: 'prune-download-recovery', status: 'error', message: String(error) };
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
    const archiveDir = process.env.AUDIT_ARCHIVE_DIR?.trim() || path.join(resolveDataRoot(), 'audit-archive');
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

// ---- 任务 6b：下载事件 / 下载会话留存清理 ----

const PRUNE_BATCH_SIZE = 5000;

/**
 * 分批删除过期行，避免大表一次性 DELETE 长时间占用 SQLite 写锁。
 */
async function deleteOlderInBatches(
  db: Db,
  tableName: 'download_events' | 'download_sessions' | 'free_quota_grants',
  cutoffUnix: number,
): Promise<number> {
  let total = 0;
  for (;;) {
    const res = db.run(
      sql.raw(
        `DELETE FROM ${tableName} WHERE id IN (SELECT id FROM ${tableName} WHERE created_at < ${Math.floor(cutoffUnix)} LIMIT ${PRUNE_BATCH_SIZE})`,
      ),
    );
    const changes = res.changes ?? 0;
    total += changes;
    if (changes < PRUNE_BATCH_SIZE) break;
  }
  return total;
}

/**
 * 删除 created_at < N 天前的 download_events。留存天数优先 settings 表（前端可调），
 * 默认 90 天。这是 web 事件缓冲持续写入的表，不做清理会无限膨胀。
 */
export async function pruneDownloadEvents(db: Db): Promise<MaintenanceResult> {
  try {
    const days = await downloadEventRetentionDays(db);
    const cutoff = daysAgoUnix(days);
    const count = await deleteOlderInBatches(db, 'download_events', cutoff);
    logger.info('pruned download events', { count, retentionDays: days });
    return { task: 'prune-download-events', status: 'ok', message: `Pruned ${count} download event(s) older than ${days} days`, count };
  } catch (err) {
    logger.error('prune download events failed', { error: String(err) });
    return { task: 'prune-download-events', status: 'error', message: String(err) };
  }
}

/**
 * 删除 created_at < N 天前的 download_sessions。留存天数优先 settings 表（前端可调），
 * 默认 90 天。
 */
export async function pruneDownloadSessions(db: Db): Promise<MaintenanceResult> {
  try {
    const days = await downloadSessionRetentionDays(db);
    const cutoff = daysAgoUnix(days);
    const count = await deleteOlderInBatches(db, 'download_sessions', cutoff);
    logger.info('pruned download sessions', { count, retentionDays: days });
    return { task: 'prune-download-sessions', status: 'ok', message: `Pruned ${count} download session(s) older than ${days} days`, count };
  } catch (err) {
    logger.error('prune download sessions failed', { error: String(err) });
    return { task: 'prune-download-sessions', status: 'error', message: String(err) };
  }
}

/**
 * 清理已超过滑动窗口的免费高速直链领取记录（free_quota_grants）。
 * 保留天数 = max(free_direct.window_days + 7, 35)，确保活跃窗口不被误删。
 */
export async function pruneFreeQuotaGrants(db: Db): Promise<MaintenanceResult> {
  try {
    const windowDays = await readRetentionSetting(db, SETTINGS_KEYS.FREE_DIRECT_WINDOW_DAYS, 7);
    const retentionDays = Math.max(windowDays + 7, 35);
    const cutoff = daysAgoUnix(retentionDays);
    const count = await deleteOlderInBatches(db, 'free_quota_grants', cutoff);
    logger.info('pruned free quota grants', { count, retentionDays });
    return {
      task: 'prune-free-quota-grants',
      status: 'ok',
      message: `Pruned ${count} free quota grant(s) older than ${retentionDays} days`,
      count,
    };
  } catch (err) {
    logger.error('prune free quota grants failed', { error: String(err) });
    return { task: 'prune-free-quota-grants', status: 'error', message: String(err) };
  }
}

/**
 * 定期清理超过 90 天的后台登录日志（login_logs），防止无限增长。
 */
export async function pruneLoginLogsTask(db: Db): Promise<MaintenanceResult> {
  try {
    const days = 90;
    const count = await pruneLoginLogs(db, days);
    logger.info('pruned login logs', { count, retentionDays: days });
    return {
      task: 'prune-login-logs',
      status: 'ok',
      message: `Pruned ${count} login log(s) older than ${days} days`,
      count,
    };
  } catch (err) {
    logger.error('prune login logs failed', { error: String(err) });
    return { task: 'prune-login-logs', status: 'error', message: String(err) };
  }
}

/**
 * 清理已失效的管理员会话（admin_sessions）：删除「已撤销」或「已过期」的记录。
 *
 * 这些记录无进一步业务价值——撤销/登录动作已分别落在 audit_logs 与 login_logs，
 * admin_sessions 本身只需保留「当前有效」的行用于会话管理与撤销。若不清理，
 * 反复登录会在「在线会话」列表堆积大量「已失效」行。
 */
export async function pruneAdminSessions(db: Db): Promise<MaintenanceResult> {
  try {
    const now = nowUnix();
    const result = await db.delete(adminSessions).where(
      sql`${adminSessions.revoked_at} IS NOT NULL OR ${adminSessions.expires_at} < ${now}`,
    );
    const count = result.changes ?? 0;
    logger.info('pruned admin sessions', { count });
    return { task: 'prune-admin-sessions', status: 'ok', message: `Pruned ${count} admin session(s)`, count };
  } catch (err) {
    logger.error('prune admin sessions failed', { error: String(err) });
    return { task: 'prune-admin-sessions', status: 'error', message: String(err) };
  }
}

// ---- 任务 7：定时数据库快照备份 ----

/** 记录上次自动备份完成时间，避免同一进程内重复快照（多实例部署由互斥锁/时间窗保证）。 */
let lastAutoBackupAt = 0;

/** 可注入的快照函数（测试替换用），默认调用 db 层的在线备份原语。 */
const snapshotForTest = (globalThis as { __cncopyAutoBackupSnapshotForTest?: typeof snapshotDbTo })
  .__cncopyAutoBackupSnapshotForTest;

/**
 * 定时备份任务：消费 settings 的 backup.enabled / backup.interval_hours /
 * backup.retention_days，按周期生成 SQLite 在线快照并清理过期快照。
 *
 * - 关闭（默认）时跳过，但仍执行保留窗口清理，避免开启后改小天数时旧快照残留；
 * - 周期未到时跳过（依据最近一次成功快照的时间戳）；
 * - 快照与 admin「立即备份」同目录（backups/），文件名前缀 cncopy-auto-，
 *   保留清理只针对该前缀，不会误删手动/导入快照。
 */
export async function runBackupTask(db: Db): Promise<MaintenanceResult> {
  try {
    const cfg = await readBackupSettings(db);
    const dir = backupsDir();

    // 保留窗口清理：无论开关如何都执行（与文件系统状态对齐）。
    const pruned = pruneAutoBackups(dir, cfg.retentionDays);

    if (!cfg.enabled) {
      return {
        task: 'auto-backup',
        status: 'ok',
        message: 'disabled',
        count: pruned,
      };
    }

    // 周期判定：以目录内最新自动快照的文件时间为准（跨进程/重启后仍正确），
    // 进程内存缓存仅作快速路径。文件名解析失败时回退 mtime。
    const latest = latestAutoBackupMs(dir);
    const reference = Math.max(latest ?? 0, lastAutoBackupAt);
    const intervalMs = cfg.intervalHours * 60 * 60 * 1000;
    if (reference > 0 && Date.now() - reference < intervalMs) {
      const hoursLeft = Math.max(0, (intervalMs - (Date.now() - reference)) / 3_600_000);
      return {
        task: 'auto-backup',
        status: 'ok',
        message: `not due yet (${hoursLeft.toFixed(1)}h left of ${cfg.intervalHours}h)`,
        count: pruned,
      };
    }

    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(dir, `${AUTO_BACKUP_PREFIX}${stamp}.db`);

    const snapshot = snapshotForTest ?? snapshotDbTo;
    await snapshot(target);
    lastAutoBackupAt = Date.now();

    const size = statSync(target).size;
    await writeSystemLog(db, {
      service: 'maintenance',
      level: 'info',
      message: 'auto backup snapshot created',
      context: {
        name: path.basename(target),
        size,
        interval_hours: cfg.intervalHours,
        retention_days: cfg.retentionDays,
        pruned,
      },
    });
    logger.info('auto backup created', { name: path.basename(target), size, pruned });
    return {
      task: 'auto-backup',
      status: 'ok',
      message: `Snapshot ${path.basename(target)} created (${size} bytes), pruned ${pruned}`,
      count: pruned + 1,
    };
  } catch (err) {
    logger.error('auto backup failed', { error: String(err) });
    return { task: 'auto-backup', status: 'error', message: String(err) };
  }
}

/** 目录内最新自动快照的时间（ms）；无则 null。文件名时间戳优先，解析失败回退 mtime。 */
function latestAutoBackupMs(dir: string): number | null {
  if (!existsSync(dir)) return null;
  let latest: number | null = null;
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(AUTO_BACKUP_PREFIX) || !name.endsWith('.db')) continue;
    const parsed = parseAutoBackupTime(name);
    let t = parsed;
    if (t === null) {
      try {
        t = statSync(path.join(dir, name)).mtimeMs;
      } catch {
        continue;
      }
    }
    if (t !== null && (latest === null || t > latest)) latest = t;
  }
  return latest;
}

// ---- 编排 ----

export interface MaintenanceReport {
  durationMs: number;
  results: MaintenanceResult[];
}

async function checkPanHealth(db: Db): Promise<MaintenanceResult> {
  const task = 'check-pan-health';
  try {
    const { checked, invalidCount, unknownCount } = await checkPanLinks(db, { scheduled: true });
    if (checked) logger.info('pan health', { checked, invalidCount, unknownCount });
    return { task, status: 'ok', count: checked, message: `巡检 ${checked} 条，失效 ${invalidCount} 条，待确认 ${unknownCount} 条` };
  } catch (error) {
    return { task, status: 'error', message: String(error) };
  }
}

/**
 * 运行全部维护任务。
 */
export async function runMaintenance(db: Db): Promise<MaintenanceReport> {
  const started = Date.now();
  logger.info('maintenance cycle started');
  await recordJobStart(db, 'maintenance', {
    expectedIntervalSec: Math.max(60, Math.round(maintenanceIntervalMs() / 1000)),
    maxRuntimeSec: 120,
  });

  const results: MaintenanceResult[] = [];

  // 任务按依赖顺序执行（每个任务独立，互不依赖）
  const tasks: Array<[string, (db: Db) => Promise<MaintenanceResult>]> = [
    ['auto-backup', runBackupTask],
    ['expire-tickets', expireTickets],
    ['rotate-audit-logs', rotateAuditLogs],
    ['disable-expired-codes', disableExpiredCodes],
    ['clean-metrics', cleanMetrics],
    ['check-consistency', checkConsistency],
    ['check-pan-health', checkPanHealth],
    ['publish-scheduled',async db=>{
     const task='publish-scheduled'
     try{
       const count=publishScheduled(db)
       return {task,status:'ok',count,message:'已定时发布 '+count+' 个版本'}
     }catch(error){return {task,status:'error',message:String(error)}}
    }],
    ['check-alerts', (db) => checkAlerts(db, results)],
    ['prune-system-logs', pruneLogs],
    ['prune-download-events', pruneDownloadEvents],
    ['prune-download-sessions', pruneDownloadSessions],
    ['prune-free-quota-grants', pruneFreeQuotaGrants],
    ['prune-download-recovery', pruneDownloadRecovery],
    ['prune-admin-sessions', pruneAdminSessions],
    ['prune-login-logs', pruneLoginLogsTask],
    ['daily-report',async db=>{
 const task='daily-report'
 try{const count=await sendDailyReport(db);return {task,status:'ok',count,message:count?'日报已发送':'无需发送'}}
 catch(error){return {task,status:'error',message:String(error)}}
 }],
    ['member-mail', async db => {
      const task = 'member-mail';
      try {
        const { sent, failed } = await deliverUpdates(db);
        return { task, status: failed ? 'error' : 'ok', message: '版本提醒已发送 ' + sent + '，失败 ' + failed, count: sent };
      } catch {
        return { task, status: 'error', message: '版本提醒任务执行失败' };
      }
    }],
  ];

  for (const [name, fn] of tasks) {
    const result = await fn(db);
    results.push(result);
    if (result.status === 'error') {
      logger.warn(`maintenance task failed: ${name}`, { error: result.message });
    }
  }

  const durationMs = Date.now() - started;
  const failedResults = results.filter((r) => r.status === 'error');
  const failedCount = failedResults.length;

  await recordJobFinish(
    db,
    'maintenance',
    failedCount === 0,
    durationMs,
    failedCount > 0 ? failedResults.map((r) => `${r.task}: ${r.message}`).join('; ') : null,
  );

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
