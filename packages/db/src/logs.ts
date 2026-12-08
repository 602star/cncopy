import { desc, eq, gte, lte, sql, systemLogs } from './index';
import type { Db } from './client';

/**
 * 系统运行日志读写（G8）。
 *
 * 写入为 best-effort：日志落库失败只吞掉错误，绝不打断主流程。
 * 读取由 admin 的 /api/logs 使用。
 */

export type SystemLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface WriteSystemLogInput {
  level?: SystemLogLevel;
  service: string;
  message: string;
  context?: Record<string, unknown>;
}

export async function writeSystemLog(db: Db, input: WriteSystemLogInput): Promise<void> {
  try {
    await db.insert(systemLogs).values({
      level: input.level ?? 'info',
      service: input.service,
      message: input.message,
      context: input.context ?? null,
    });
  } catch {
    // best-effort：日志失败不影响业务。
  }
}

export interface SystemLogRow {
  id: number;
  level: string;
  service: string;
  message: string;
  context: Record<string, unknown> | null;
  created_at: Date;
}

export interface ListSystemLogsInput {
  limit?: number;
  /** 游标：仅返回 id < before 的记录（配合 limit 实现「加载更多」）。 */
  before?: number;
  level?: SystemLogLevel;
  service?: string;
  /** 仅返回该关键字的 message 包含匹配。 */
  query?: string;
  /** 按 context.request_id 精确筛选。 */
  requestId?: string;
  /** 起始时间（含，按 created_at）。 */
  from?: Date;
  /** 结束时间（含，按 created_at）。 */
  to?: Date;
}

export async function listSystemLogs(db: Db, input: ListSystemLogsInput = {}): Promise<SystemLogRow[]> {
  const limit = Math.min(500, Math.max(1, input.limit ?? 200));

  const conditions = [];
  if (input.before !== undefined) conditions.push(sql`${systemLogs.id} < ${input.before}`);
  if (input.level) conditions.push(eq(systemLogs.level, input.level));
  if (input.service) conditions.push(eq(systemLogs.service, input.service));
  if (input.query && input.query.trim().length > 0) {
    conditions.push(sql`${systemLogs.message} LIKE ${`%${input.query.trim()}%`}`);
  }
  if (input.requestId && input.requestId.trim().length > 0) {
    conditions.push(sql`json_extract(${systemLogs.context}, '$.request_id') = ${input.requestId.trim()}`);
  }
  if (input.from) conditions.push(gte(systemLogs.created_at, input.from));
  if (input.to) conditions.push(lte(systemLogs.created_at, input.to));

  const rows = await db
    .select({
      id: systemLogs.id,
      level: systemLogs.level,
      service: systemLogs.service,
      message: systemLogs.message,
      context: systemLogs.context,
      created_at: systemLogs.created_at,
    })
    .from(systemLogs)
    .where(conditions.length > 0 ? sql.join(conditions, sql` AND `) : undefined)
    .orderBy(desc(systemLogs.id))
    .limit(limit);

  return rows;
}

/** 清理 N 天前的日志（配合 maintenance 轮转，防止膨胀）。 */
export async function pruneSystemLogs(db: Db, retentionDays: number): Promise<number> {
  // created_at 为 integer(mode: 'timestamp')，存储 Unix 秒；绑定 Date 对象会被
  // better-sqlite3 拒绝，故转换为秒级数值后再比较。
  const cutoff = Math.floor((Date.now() - retentionDays * 86400_000) / 1000);
  const result = await db.delete(systemLogs).where(sql`${systemLogs.created_at} < ${cutoff}`);
  return result.changes ?? 0;
}
