import { createHash } from 'node:crypto';
import { adminSessions, and, createDb, desc, eq, gt, isNull, ne } from '@cncopy/db';
import { getPool } from './db';

/**
 * 管理员会话追踪（V2）。
 *
 * 在 HMAC 无状态签名之上叠加 admin_sessions 表，实现会话可查询 / 可撤销。
 * token 中携带明文 sid，此处仅以 sha256(sid) 入库，避免泄漏原始 sid。
 */

export function sidHash(sid: string): string {
  return createHash('sha256').update(sid).digest('hex');
}

export interface SessionRow {
  id: number;
  sid_hash: string;
  created_at: Date | null;
  expires_at: Date | null;
  last_seen_at: Date | null;
  ip_hash: string | null;
  user_agent: string | null;
  revoked_at: Date | null;
  /** 派生字段：是否在线（未过期且未撤销）。 */
  active: boolean;
}

export interface CreateSessionInput {
  sid: string;
  expiresAt: number;
  ipHash?: string | null;
  userAgent?: string | null;
}

export async function createSession(input: CreateSessionInput): Promise<void> {
  const db = createDb(getPool());
  await db.insert(adminSessions).values({
    sid_hash: sidHash(input.sid),
    expires_at: new Date(input.expiresAt),
    ip_hash: input.ipHash ?? null,
    user_agent: input.userAgent ?? null,
  });
}

/** 会话是否仍然有效：存在、未撤销、未过期。 */
export async function isSessionActive(sid: string): Promise<boolean> {
  const db = createDb(getPool());
  const now = new Date();
  const rows = await db
    .select({ id: adminSessions.id })
    .from(adminSessions)
    .where(
      and(
        eq(adminSessions.sid_hash, sidHash(sid)),
        isNull(adminSessions.revoked_at),
        gt(adminSessions.expires_at, now),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** 撤销单个会话（按 sid）。 */
export async function revokeSession(sid: string): Promise<void> {
  const db = createDb(getPool());
  await db
    .update(adminSessions)
    .set({ revoked_at: new Date() })
    .where(eq(adminSessions.sid_hash, sidHash(sid)));
}

/** 撤销单个会话（按数据库 id）。 */
export async function revokeSessionById(id: number): Promise<void> {
  const db = createDb(getPool());
  await db
    .update(adminSessions)
    .set({ revoked_at: new Date() })
    .where(eq(adminSessions.id, id));
}

/** 撤销全部会话；若提供 exceptSid，则保留该会话（用于「退出所有其他会话」）。 */
export async function revokeAllSessions(exceptSid?: string): Promise<void> {
  const db = createDb(getPool());
  if (exceptSid) {
    await db
      .update(adminSessions)
      .set({ revoked_at: new Date() })
      .where(and(isNull(adminSessions.revoked_at), ne(adminSessions.sid_hash, sidHash(exceptSid))));
  } else {
    await db
      .update(adminSessions)
      .set({ revoked_at: new Date() })
      .where(isNull(adminSessions.revoked_at));
  }
}

/** 刷新会话活跃时间（节流由调用方决定）。 */
export async function touchSession(sid: string): Promise<void> {
  const db = createDb(getPool());
  await db
    .update(adminSessions)
    .set({ last_seen_at: new Date() })
    .where(eq(adminSessions.sid_hash, sidHash(sid)));
}

/** 列出全部会话（按创建时间倒序），供后台会话管理 UI。 */
export async function listSessions(): Promise<SessionRow[]> {
  const db = createDb(getPool());
  const rows = await db.select().from(adminSessions).orderBy(desc(adminSessions.created_at));
  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    sid_hash: r.sid_hash,
    created_at: r.created_at,
    expires_at: r.expires_at,
    last_seen_at: r.last_seen_at,
    ip_hash: r.ip_hash,
    user_agent: r.user_agent,
    revoked_at: r.revoked_at,
    active: r.revoked_at == null && r.expires_at != null && r.expires_at.getTime() > now,
  }));
}
