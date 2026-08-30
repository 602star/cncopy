import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SETTINGS_KEYS } from '@cncopy/db';
import { getIntSetting, getSetting } from './settings';
import { createSession, isSessionActive } from './sessions';

export const SESSION_COOKIE = 'cncopy_admin_session';

const BCRYPT_ROUNDS = 10;

/** 开发环境默认会话签名密钥；生产必须注入 SESSION_SECRET（否则无法签发会话）。 */
const DEV_DEFAULT_SESSION_SECRET = 'cncopy-dev-only-session-secret-change-in-prod';

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV !== 'production') return DEV_DEFAULT_SESSION_SECRET;
  throw new Error('SESSION_SECRET 未设置,无法签发会话');
}

/** 会话有效期（毫秒）。由 settings 的 auth.session_ttl_hours 决定，默认 12h。 */
export async function sessionTtlMs(): Promise<number> {
  const hours = await getIntSetting(SETTINGS_KEYS.SESSION_TTL_HOURS);
  const effective = hours > 0 ? hours : 12;
  return effective * 60 * 60 * 1000;
}

function sign(data: string): string {
  return createHmac('sha256', secret()).update(data).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function sha256Equal(input: string, expected: string): boolean {
  const a = createHash('sha256').update(input).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** 从 token 提取 sid；格式非法返回 null。 */
export function sidFromToken(token: string | null | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  return parts[0] ?? null;
}

export interface IssueSessionInput {
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * 签发会话：生成随机 sid + HMAC 签名，并写入 admin_sessions 行。
 * token 格式：`<sid>.<expiresAt>.<sig>`。
 */
export async function issueSession(
  input: IssueSessionInput = {},
): Promise<{ token: string; expiresAt: number }> {
  const sid = randomBytes(16).toString('hex');
  const expiresAt = Date.now() + (await sessionTtlMs());
  const data = `${sid}.${expiresAt}`;
  const sig = sign(data);

  await createSession({
    sid,
    expiresAt,
    ipHash: input.ip ? createHash('sha256').update(input.ip).digest('hex') : null,
    userAgent: input.userAgent ?? null,
  });

  return { token: `${data}.${sig}`, expiresAt };
}

/** 校验会话：签名 + 有效期 + 未撤销（查 admin_sessions）。 */
export async function verifySession(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const sid = parts[0] ?? '';
  const expiresStr = parts[1] ?? '';
  const sig = parts[2] ?? '';
  if (!sid || !expiresStr || !sig) return false;

  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;

  const expected = sign(`${sid}.${expiresStr}`);
  if (!safeEqual(sig, expected)) return false;

  return isSessionActive(sid);
}

/** 生成 bcrypt 密码哈希。 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/** 开发环境默认管理员密码；生产必须通过部署环境注入 ADMIN_PASSWORD（否则无法登录）。 */
const DEV_DEFAULT_PASSWORD = 'admin123456';

/**
 * 校验密码：DB 哈希优先（bcrypt），无哈希时回退 ADMIN_PASSWORD 环境变量，
 * 开发环境再回退到默认密码；生产 fail-closed（未配置则无法登录）。
 */
export async function passwordMatches(input: string): Promise<boolean> {
  const stored = await getSetting(SETTINGS_KEYS.PASSWORD_HASH);
  if (stored) return bcrypt.compare(input, stored);

  const envPw = process.env.ADMIN_PASSWORD;
  if (envPw) return sha256Equal(input, envPw);

  if (process.env.NODE_ENV !== 'production') {
    return sha256Equal(input, DEV_DEFAULT_PASSWORD);
  }
  return false;
}

/** 解析当前管理员账号名：ADMIN_USERNAME 环境变量优先，其次 settings，缺省 'admin'。 */
export async function adminUsername(): Promise<string> {
  const env = (process.env.ADMIN_USERNAME ?? '').trim();
  if (env) return env;
  const s = (await getSetting(SETTINGS_KEYS.USERNAME)).trim();
  return s || 'admin';
}

/** 恒定时间校验管理员账号名（避免用户名枚举）。 */
export async function usernameMatches(input: string): Promise<boolean> {
  return sha256Equal(input, await adminUsername());
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

export async function isAuthenticated(request: Request): Promise<boolean> {
  return verifySession(readCookie(request, SESSION_COOKIE));
}

export function clientIp(request: Request): string | null {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() ?? null;
  return request.headers.get('x-real-ip') ?? null;
}
