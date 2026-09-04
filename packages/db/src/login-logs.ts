import { and, count, desc, eq, gte, like, lte, sql, loginLogs } from './index';
import type { Db } from './client';

/**
 * 登录日志读写（安全审计）。
 *
 * 写入为 best-effort：登录日志落库失败只吞掉错误，绝不打断登录流程。
 * 读取由 admin 的 /api/login-logs 使用。
 */

export type LoginLogStatus = 'success' | 'fail' | 'lockout';

export interface WriteLoginLogInput {
  username: string;
  ip: string;
  address?: string | null;
  method?: string;
  status: LoginLogStatus;
  userAgent?: string | null;
  message?: string | null;
}

export async function writeLoginLog(db: Db, input: WriteLoginLogInput): Promise<void> {
  try {
    await db.insert(loginLogs).values({
      username: input.username,
      ip: input.ip,
      address: input.address ?? null,
      method: input.method ?? 'password',
      status: input.status,
      user_agent: input.userAgent ?? null,
      message: input.message ?? null,
    });
  } catch {
    // best-effort：登录日志失败不影响登录主流程。
  }
}

export interface LoginLogRow {
  id: number;
  username: string;
  ip: string;
  address: string | null;
  method: string;
  status: string;
  user_agent: string | null;
  message: string | null;
  created_at: Date;
}

export interface ListLoginLogsInput {
  page?: number;
  pageSize?: number;
  status?: string;
  /** 按用户名精确匹配。 */
  username?: string;
  /** 按 IP / 用户名 / message 模糊匹配。 */
  query?: string;
  from?: Date;
  to?: Date;
}

export interface ListLoginLogsResult {
  logs: LoginLogRow[];
  total: number;
  page: number;
  pageSize: number;
}

export async function listLoginLogs(db: Db, input: ListLoginLogsInput = {}): Promise<ListLoginLogsResult> {
  const page = Math.max(1, input.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, input.pageSize ?? 20));

  const conditions = [];
  if (input.status) conditions.push(eq(loginLogs.status, input.status));
  if (input.username) conditions.push(eq(loginLogs.username, input.username));
  if (input.query && input.query.trim().length > 0) {
    const q = `%${input.query.trim()}%`;
    conditions.push(sql`(${loginLogs.ip} LIKE ${q} OR ${loginLogs.username} LIKE ${q} OR ${loginLogs.message} LIKE ${q})`);
  }
  if (input.from) conditions.push(gte(loginLogs.created_at, input.from));
  if (input.to) conditions.push(lte(loginLogs.created_at, input.to));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRow] = await db.select({ total: count() }).from(loginLogs).where(where);
  const total = totalRow?.total ?? 0;

  const logs = await db
    .select({
      id: loginLogs.id,
      username: loginLogs.username,
      ip: loginLogs.ip,
      address: loginLogs.address,
      method: loginLogs.method,
      status: loginLogs.status,
      user_agent: loginLogs.user_agent,
      message: loginLogs.message,
      created_at: loginLogs.created_at,
    })
    .from(loginLogs)
    .where(where)
    .orderBy(desc(loginLogs.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { logs, total, page, pageSize };
}

/** 清理 N 天前的登录日志（配合 maintenance 轮转，防止膨胀）。 */
export async function pruneLoginLogs(db: Db, retentionDays: number): Promise<number> {
  // created_at 为 integer(mode: 'timestamp')，存储 Unix 秒；绑定 Date 对象会被
  // better-sqlite3 拒绝，故转换为秒级数值后再比较。
  const cutoff = Math.floor((Date.now() - retentionDays * 86400_000) / 1000);
  const result = await db.delete(loginLogs).where(sql`${loginLogs.created_at} < ${cutoff}`);
  return result.changes ?? 0;
}
