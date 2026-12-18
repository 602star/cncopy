import { NextResponse } from 'next/server';
import { resolveAppSecret } from '@cncopy/shared/app-secret';
import { createDb, mailEvents } from '@cncopy/db';
import {
  bindMemberCode,
  issuePin,
  logoutMember,
  memberLifetime,
  memberMailConfig,
  mailFailure,
  memberProfile,
  sendMemberMail,
  subscribeMember,
  unsubscribeMember,
  verifyPin,
} from '@cncopy/services';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { MEMBER_COOKIE, memberCookie, requestMember, sameSitePost } from '@/lib/member';
import { getPool } from '@/lib/db';
import { checkRateLimit } from '@/lib/rate-limit';
import { clientIp } from '@/lib/client-ip';

const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' };
const reply = (data: unknown, status = 200) => NextResponse.json(data, { headers, status });
const error = (message: string, status = 400) => reply({ error: message }, status);
const cookie = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};
const unavailable = () => error('本站暂未开放邮箱登录，请稍后再试。', 503);

export async function GET(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) return error('站点不可用', 404);
  const db = createDb(getPool());
  const member = requestMember(request, site.id);
  return reply({
    available: !!(memberMailConfig(db) && resolveAppSecret('ticket')),
    profile: member ? memberProfile(db, member) : null,
  });
}

export async function POST(request: Request) {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site || !sameSitePost(request)) return error('请求来源无效', 403);
  const ip = clientIp(request);
  const limited = () => error('操作过于频繁，请稍后再试。', 429);
  if (!checkRateLimit('member:' + site.id + ':' + ip, 30, 60000).allowed) return limited();
  const body = await request.json().catch(() => null);
  const action = body?.action;
  const platforms = body?.platforms;
  if (
    platforms !== undefined &&
    (!Array.isArray(platforms) ||
      platforms.length > 5 ||
      platforms.some((p) => !['windows', 'macos', 'linux', 'android', 'other'].includes(p)) ||
      new Set(platforms).size !== platforms.length)
  )
    return error('请选择有效系统。');
  const db = createDb(getPool());
  if (action === 'logout') {
    logoutMember(db, memberCookie(request) ?? '');
    const response = reply({ ok: true });
    response.cookies.set(MEMBER_COOKIE, '', { ...cookie, maxAge: 0 });
    return response;
  }
  if (action === 'unsubscribe' && typeof body.key === 'string' && /^[\w-]{43}$/.test(body.key)) {
    unsubscribeMember(db, site.id, body.key);
    return reply({ ok: true });
  }
  if (action === 'send' || action === 'login') {
    const secret = resolveAppSecret('ticket');
    const config = memberMailConfig(db);
    if (!secret || !config) return unavailable();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[a-z0-9_+.-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email))
      return error('请输入有效邮箱。');
    if (action === 'send') {
      if (
        !checkRateLimit('pin:' + ip, 6, 600000).allowed ||
        !checkRateLimit('pin-mail:' + email, 6, 3600000).allowed ||
        !checkRateLimit('pin-site:' + site.id, 100, 60000).allowed
      )
        return limited();
      const pin = issuePin(db, secret, site.id, email);
      if (!pin) return error('请等待 60 秒后再发送。', 429);
      try {
        await sendMemberMail(
          config,
          email,
          site.domain + ' 登录验证码',
          '你的登录验证码为 ' + pin + '，10 分钟内有效。请勿转发。如非本人操作，请忽略此邮件。',
        );
      } catch (e) {
        db.insert(mailEvents)
          .values({ site_id: site.id, status: 'failed', reason: mailFailure(e).reason })
          .run();
        return error('邮件发送失败，请稍后再试。', 503);
      }
      db.insert(mailEvents).values({ site_id: site.id, status: 'accepted' }).run();
      return reply({ ok: true });
    }
    if (typeof body.pin !== 'string' || !/^\d{6}$/.test(body.pin))
      return error('请输入六位验证码。');
    const verified = verifyPin(db, secret, site.id, email, body.pin);
    if (!verified) return error('验证码错误或已失效，请重试或重新获取。');
    if (body.subscribe === true && !verified.member.bounced_at && memberMailConfig(db, 'updates'))
      subscribeMember(db, verified.member.id, platforms);
    const response = reply({ ok: true });
    response.cookies.set(MEMBER_COOKIE, verified.session, { ...cookie, maxAge: memberLifetime });
    return response;
  }
  const member = requestMember(request, site.id);
  if (!member) return error('请重新登录。', 401);
  if (action === 'subscribe') {
    if (!memberMailConfig(db, 'updates') || member.bounced_at)
      return error('版本提醒已暂停。', 503);
    subscribeMember(db, member.id, platforms);
  } else if (action === 'unsubscribe' && !('key' in body)) {
    if (member.unsubscribe_key) unsubscribeMember(db, site.id, member.unsubscribe_key);
  } else if (action === 'bind') {
    const pepper = resolveAppSecret('redeem');
    if (!pepper) return error('本站暂未开启下载码。', 503);
    if (
      typeof body.code !== 'string' ||
      body.code.length > 128 ||
      !bindMemberCode(db, site.id, member.id, body.code, pepper)
    )
      return error('无法绑定，请确认是本站有效、有剩余次数且尚未绑定的个人下载码。');
  } else return error('无效操作');
  return reply({ ok: true });
}
