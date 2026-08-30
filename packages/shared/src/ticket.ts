import { createHmac, randomBytes } from 'node:crypto';

/**
 * Download Ticket 纯逻辑(依据 V1_IMPLEMENTATION_PLAN.md §6.1)。
 *
 * Ticket 由平台签发,明文只返回一次;DB 只存 HMAC 摘要。
 * TTL 默认 10 分钟,scope = one site + one asset。
 */

export const TICKET_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_MAX_REQUESTS = 16;

/** CSPRNG 生成 Ticket token(默认 32 字节 = 256-bit 熵),base64url。 */
export function generateTicketToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** HMAC-SHA256(secret, token),hex 输出;secret 仅存于环境/Secret Manager。 */
export function hashTicketToken(secret: string, token: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

export function isTicketExpired(expiresAt: Date, now: Date = new Date()): boolean {
  return now.getTime() > expiresAt.getTime();
}

/** 计算 Ticket 过期时间(now + ttl)。 */
export function ticketExpiresAt(now: Date, ttlMs: number = TICKET_TTL_MS): Date {
  return new Date(now.getTime() + ttlMs);
}
