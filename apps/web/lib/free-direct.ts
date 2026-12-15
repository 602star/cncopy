import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createDb } from '@cncopy/db';
import { loadPlatformEnv } from '@cncopy/config';
import {
  hashVisitorIdentity,
  issueFreeDirectTicket,
  readFreeDirectConfig,
  toPublicFreeDirectConfig,
  lookupTicketReplay, freeReplayBinding,
  type FreeDirectConfig,
  type IssueFreeDirectOutcome,
  type PublicFreeDirectConfig,
} from '@cncopy/services';
import { getPool } from './db';

export const VISITOR_COOKIE_NAME = 'cncopy_vid';

/** 校验并归一化前端上传的 FingerprintJS visitorId（仅允许安全字符，防止注入或超长垃圾串）。 */
export function sanitizeFingerprint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (s.length < 8 || s.length > 128) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  return s;
}

function readCookieValue(request: Request, name: string): string | null {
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

function signVisitorId(secret: string, id: string): string {
  return createHmac('sha256', secret).update(`vid-cookie:${id}`).digest('hex').slice(0, 24);
}

function verifyVisitorCookie(secret: string, raw: string | null): string | null {
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const id = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{24}$/.test(sig)) return null;
  const expected = signVisitorId(secret, id);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return id;
}

/** 读取或签发服务端签名访客 ID Cookie（防客户端篡改）。 */
export function resolveVisitorId(
  request: Request,
  secret: string,
): { visitorId: string; cookieValue: string; isNew: boolean } {
  const existing = verifyVisitorCookie(secret, readCookieValue(request, VISITOR_COOKIE_NAME));
  if (existing) {
    return {
      visitorId: existing,
      cookieValue: `${existing}.${signVisitorId(secret, existing)}`,
      isNew: false,
    };
  }
  const fresh = randomBytes(16).toString('hex');
  return {
    visitorId: fresh,
    cookieValue: `${fresh}.${signVisitorId(secret, fresh)}`,
    isNew: true,
  };
}

/** 读取当前免费高速直链服务端完整配置。 */
export function getFreeDirectConfig(): FreeDirectConfig {
  return readFreeDirectConfig(createDb(getPool()));
}

/** 读取可安全传给前端组件的公开配置（不含 Secret Key）。 */
export function getPublicFreeDirectConfig(): PublicFreeDirectConfig {
  try {
    return toPublicFreeDirectConfig(getFreeDirectConfig());
  } catch {
    return {
      enabled: false,
      windowDays: 7,
      maxUses: 1,
      maxFileMb: 0,
      turnstileEnabled: false,
      turnstileSiteKey: '',
    };
  }
}

/** 调用 Cloudflare Turnstile siteverify 校验人机 token（5 秒超时）。 */
export async function verifyTurnstileToken(
  secretKey: string,
  token: string,
  remoteIp?: string,
): Promise<boolean> {
  if (!secretKey || !token) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const form = new URLSearchParams();
    form.set('secret', secretKey);
    form.set('response', token);
    if (remoteIp && remoteIp !== 'unknown') {
      form.set('remoteip', remoteIp);
    }
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json().catch(() => null)) as { success?: unknown } | null;
    return data?.success === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function freeDirectSecrets(): { ticketSecret: string; identityPepper: string } | null {
  const env = loadPlatformEnv();
  if (!env.TICKET_SIGNING_SECRET) return null;
  return {
    ticketSecret: env.TICKET_SIGNING_SECRET,
    identityPepper: env.REDEEM_CODE_PEPPER || env.TICKET_SIGNING_SECRET,
  };
}

export function issueFreeDirectForSite(input: {
  projectId: number;
  siteId: number;
  assetId: number;
  visitorId: string;
  fingerprint: string | null;
  ip: string;
  config: FreeDirectConfig;
  ticketSecret: string;
  identityPepper: string;
  requestKey?: string;
  memberId?: number;
  conversionVisitId?: number | null;
}): IssueFreeDirectOutcome {
  return issueFreeDirectTicket({
    db: createDb(getPool()),
    projectId: input.projectId,
    siteId: input.siteId,
    assetId: input.assetId,
    visitorIdHash: hashVisitorIdentity(input.identityPepper, 'vid', input.visitorId),
    fpHash: input.fingerprint
      ? hashVisitorIdentity(input.identityPepper, 'fp', input.fingerprint)
      : null,
    ipHash: hashVisitorIdentity(input.identityPepper, 'ip', input.ip),
    ticketSecret: input.ticketSecret,
    config: input.config,
    requestKey: input.requestKey,
    memberId: input.memberId,
    conversionVisitId: input.conversionVisitId,
  });
}


export function replayFreeDirect(input: { siteId: number; assetId: number; ip: string;
  fingerprint: string | null; ticketSecret: string; identityPepper: string; requestKey?: string;
}): IssueFreeDirectOutcome | null {
  return lookupTicketReplay(createDb(getPool()), input.ticketSecret, input.requestKey,
    freeReplayBinding(input.siteId, input.assetId,
      hashVisitorIdentity(input.identityPepper, 'ip', input.ip),
      input.fingerprint ? hashVisitorIdentity(input.identityPepper, 'fp', input.fingerprint) : null));
}
