import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  createDb,
  eq,
  isBotUserAgent,
  parseTrafficSource,
  parseUserAgent,
  recordPageViewsBatch,
  settings,
  SETTINGS_KEYS,
  type PageViewInsert,
} from '@cncopy/db';
import { getPool } from '@/lib/db';
import { resolvePrimarySiteForRoute, isPreviewRequest } from '@/lib/site-context';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { isLocalHost } from '@/lib/download-origin';
import { MEMBER_COOKIE } from '@/lib/member';

export const runtime = 'nodejs';

const VID_COOKIE = 'cncopy_vid';
const SID_COOKIE = 'cncopy_sid';
const VID_MAX_AGE = 365 * 86_400;
const SID_MAX_AGE = 30 * 60;
const FLUSH_INTERVAL_MS = 2_000;
const FLUSH_BATCH_SIZE = 50;
const MAX_PENDING = 2_000;

const g = globalThis as unknown as {
  __cncopyPvQueue?: PageViewInsert[];
  __cncopyPvTimer?: ReturnType<typeof setTimeout>;
  __cncopyPvRetention?: { days: number; expiresAt: number };
};

function getRetentionDays(): number {
  const now = Date.now();
  if (g.__cncopyPvRetention && g.__cncopyPvRetention.expiresAt > now) {
    return g.__cncopyPvRetention.days;
  }
  let days = 90;
  try {
    const row = createDb(getPool())
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, SETTINGS_KEYS.PAGE_VIEW_RETENTION_DAYS))
      .get();
    const n = Number(row?.value);
    if (Number.isFinite(n) && n >= 1 && n <= 365) days = Math.floor(n);
  } catch {
    // fallback 90
  }
  g.__cncopyPvRetention = { days, expiresAt: now + 5 * 60_000 };
  return days;
}

function flushPvQueue(): void {
  if (g.__cncopyPvTimer) {
    clearTimeout(g.__cncopyPvTimer);
    g.__cncopyPvTimer = undefined;
  }
  const queue = g.__cncopyPvQueue;
  if (!queue || queue.length === 0) return;
  const batch = queue.splice(0, queue.length);
  try {
    recordPageViewsBatch(getPool(), batch, getRetentionDays());
  } catch {
    // 观测写入失败绝不影响业务请求。
  }
}

function enqueuePv(item: PageViewInsert): void {
  if (!g.__cncopyPvQueue) g.__cncopyPvQueue = [];
  if (g.__cncopyPvQueue.length >= MAX_PENDING) g.__cncopyPvQueue.shift();
  g.__cncopyPvQueue.push(item);
  if (g.__cncopyPvQueue.length >= FLUSH_BATCH_SIZE) {
    setImmediate(flushPvQueue);
    return;
  }
  if (!g.__cncopyPvTimer) {
    g.__cncopyPvTimer = setTimeout(flushPvQueue, FLUSH_INTERVAL_MS);
    g.__cncopyPvTimer.unref?.();
  }
}

function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const val = part.slice(idx + 1).trim();
      return val || null;
    }
  }
  return null;
}

function readGeo(headers: Headers): { country: string | null; city: string | null } {
  const rawCountry = (headers.get('cf-ipcountry') ?? headers.get('x-geo-country') ?? '').trim();
  const country =
    rawCountry && rawCountry !== 'XX' && rawCountry !== 'T1' && rawCountry !== '0'
      ? rawCountry
      : null;
  const rawCity = (headers.get('cf-ipcity') ?? headers.get('x-geo-city') ?? '').trim();
  const city = rawCity && rawCity !== '0' ? rawCity : null;
  return { country, city };
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export async function POST(request: Request) {
  const ua = request.headers.get('user-agent');
  if (isBotUserAgent(ua)) {
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const site = await resolvePrimarySiteForRoute(false);
  if (!site || (await isPreviewRequest())) {
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const ip = clientIp(request) ?? null;
  const limit = checkRateLimit(`pv:${site.id}:${ip ?? 'unknown'}`, 120, 60_000);
  if (!limit.allowed) {
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const body = (await request.json().catch(() => null)) as {
    path?: unknown;
    referrer?: unknown;
    utmSource?: unknown;
    utmCampaign?: unknown;
  } | null;

  const rawPath = typeof body?.path === 'string' ? body.path.trim() : '';
  if (!rawPath || !rawPath.startsWith('/')) {
    return new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const cookieHeader = request.headers.get('cookie');
  const existingVid = parseCookie(cookieHeader, VID_COOKIE);
  const existingSid = parseCookie(cookieHeader, SID_COOKIE);
  const isNewVisitor = !existingVid;
  const isSessionEntry = !existingSid;
  const visitorId = existingVid ?? randomBytes(12).toString('hex');
  const sessionId = existingSid ?? randomBytes(12).toString('hex');
  const isMember = !!parseCookie(cookieHeader, MEMBER_COOKIE);

  const referrer = typeof body?.referrer === 'string' ? body.referrer.trim() : '';
  const utmSource =
    typeof body?.utmSource === 'string' && body.utmSource.trim() ? body.utmSource.trim() : null;
  const utmCampaign =
    typeof body?.utmCampaign === 'string' && body.utmCampaign.trim()
      ? body.utmCampaign.trim()
      : null;

  const source = parseTrafficSource(referrer, request.headers.get('host') ?? site.domain);
  const { device, browser, os } = parseUserAgent(ua);
  const { country, city } = readGeo(request.headers);

  enqueuePv({
    siteId: site.id,
    path: rawPath,
    visitorId,
    sessionId,
    isNewVisitor,
    isMember,
    isSessionEntry,
    sourceType: source.sourceType,
    searchEngine: source.searchEngine,
    referrerHost: source.referrerHost,
    utmSource,
    utmCampaign,
    country,
    city,
    device,
    browser,
    os,
    ip,
    createdAtSec: Math.floor(Date.now() / 1000),
  });

  const secure = process.env.NODE_ENV === 'production' && !isLocalHost(request.headers.get('host'));
  const res = new NextResponse(null, { status: 204, headers: NO_STORE_HEADERS });
  if (isNewVisitor) {
    res.cookies.set(VID_COOKIE, visitorId, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure,
      maxAge: VID_MAX_AGE,
    });
  }
  res.cookies.set(SID_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure,
    maxAge: SID_MAX_AGE,
  });
  return res;
}
