import { classifyAsset, isDownloadableAsset } from '@cncopy/shared';
import nodemailer from 'nodemailer';
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type Db,
  desc,
  memberChallenges,
  mailEvents,
  searchVisits,
  members as m,
  memberSessions,
  projects,
  releases,
  releaseAssets,
  sites,
  siteHosts,
  settings,
  SETTINGS_KEYS as K,
} from '@cncopy/db';

export function memberMailConfig(db: Db, purpose: 'login' | 'updates' = 'login') {
  const values = new Map(
    db
      .select()
      .from(settings)
      .where(
        inArray(settings.key, [
          K.MEMBER_MAIL,
          K.MEMBER_UPDATES,
          K.ALERT_EMAIL_SMTP_HOST,
          K.ALERT_EMAIL_SMTP_PORT,
          K.ALERT_EMAIL_SMTP_SECURE,
          K.ALERT_EMAIL_USER,
          K.ALERT_EMAIL_PASS,
          K.ALERT_EMAIL_FROM,
        ]),
      )
      .all()
      .map((r) => [r.key, r.value]),
  );
  const host = values.get(K.ALERT_EMAIL_SMTP_HOST)?.trim();
  const from = values.get(K.ALERT_EMAIL_FROM)?.trim();
  const updates = values.get(K.MEMBER_UPDATES);
  const enabled =
    purpose === 'updates' && updates && updates !== 'follow' ? updates : values.get(K.MEMBER_MAIL);
  if (enabled !== 'true' || !host || !from) return null;
  const user = values.get(K.ALERT_EMAIL_USER);
  return {
    host,
    from,
    port: Number(values.get(K.ALERT_EMAIL_SMTP_PORT)) || 587,
    secure: values.get(K.ALERT_EMAIL_SMTP_SECURE) === 'true',
    auth: user ? { user, pass: values.get(K.ALERT_EMAIL_PASS) ?? '' } : undefined,
  };
}

type MailConfig = NonNullable<ReturnType<typeof memberMailConfig>>;
export async function sendMemberMail(
  config: MailConfig,
  to: string,
  subject: string,
  text: string,
) {
  const { from, ...options } = config;
  const transport = nodemailer.createTransport({
    ...options,
    requireTLS: !options.secure,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  });
  try {
    await transport.sendMail({ from, to: { name: '', address: to }, subject, text });
  } finally {
    transport.close();
  }
}

// 每个订阅只保留最新稳定版。事务只负责抢占一个投递名额，网络 I/O 在提交后执行。
function claim(db: Db, site: number, release: number, published: Date, platforms: string[]) {
  return db.transaction(
    (tx) => {
      const now = new Date();
      const candidate = tx
        .select()
        .from(m)
        .where(
          and(
            eq(m.site_id, site),
            lt(m.subscribed_at, published),
            sql`(json_array_length(${m.platforms})=0 or exists (select 1 from json_each(${m.platforms}) where value in (select value from json_each(${JSON.stringify(platforms)}))))`,
            sql`exists(select 1 from releases where id=${release} and status='ACTIVE' and issue_note is null and draft=0)`,
            isNotNull(m.unsubscribe_key),
            isNull(m.bounced_at),
            or(isNull(m.notified_at), lt(m.notified_at, published)),
            or(isNull(m.notified_release), ne(m.notified_release, release)),
            or(isNull(m.retry_at), lte(m.retry_at, now)),
            or(isNull(m.pending_release), ne(m.pending_release, release), lt(m.attempts, 4)),
          ),
        )
        .orderBy(m.id)
        .limit(1)
        .get();
      if (!candidate) return null;
      const attempts = candidate.pending_release === release ? candidate.attempts + 1 : 1;
      tx.update(m)
        .set({ pending_release: release, attempts, retry_at: new Date(Date.now() + 120000) })
        .where(eq(m.id, candidate.id))
        .run();
      return { ...candidate, attempts };
    },
    { behavior: 'immediate' },
  );
}

export async function deliverUpdates(db: Db, send = sendMemberMail) {
  const started = Date.now();
  db.delete(memberChallenges).where(lte(memberChallenges.expires_at, new Date())).run();
  db.delete(memberSessions).where(lte(memberSessions.expires_at, new Date())).run();
  const stats = { sent: 0, failed: 0 };
  const cutoff = new Date(Date.now() - 30 * 86400000);
  for (const table of [mailEvents, searchVisits]) {
    db.delete(table)
      .where(
        sql`rowid in (select rowid from ${table} where ${table.created_at}<${Math.floor(+cutoff / 1000)}
      ${table === mailEvents ? sql`and not (status='bounced' and exists (select 1 from members where members.id=mail_events.member_id and bounced_at is not null))` : sql``} limit 5000)`,
      )
      .run();
  }
  const config = memberMailConfig(db, 'updates');
  if (!config) return stats;
  const active = db
    .select({ id: sites.id, domain: sites.domain, name: projects.name, project: sites.project_id })
    .from(sites)
    .innerJoin(projects, eq(sites.project_id, projects.id))
    .innerJoin(
      siteHosts,
      and(eq(siteHosts.site_id, sites.id), eq(siteHosts.hostname, sites.domain)),
    )
    .where(
      and(
        eq(sites.status, 'ACTIVE'),
        eq(projects.status, 'ACTIVE'),
        eq(siteHosts.enabled, true),
        eq(siteHosts.host_type, 'PRIMARY'),
        sql`EXISTS (SELECT 1 FROM members WHERE site_id = ${sites.id} AND subscribed_at IS NOT NULL)`,
      ),
    )
    .orderBy(sql`(SELECT max(id) FROM mail_events WHERE site_id=${sites.id})`, sites.id)
    .all();
  // 每站一次，仍有收件人的站点回到队尾。下一轮按上次投递顺序继续。
  while (active.length && stats.sent + stats.failed < 50 && Date.now() - started < 30000) {
    const site = active.shift()!;
    const latest = db
      .select({
        id: releases.id,
        tag: releases.tag,
        visible: releases.visible_since,
        issue: releases.issue_note,
        published: releases.published_at,
      })
      .from(releases)
      .where(
        and(
          eq(releases.project_id, site.project),
          eq(releases.status, 'ACTIVE'),
          eq(releases.draft, false),
          eq(releases.prerelease, false),
          lte(releases.published_at, new Date()),
        ),
      )
      .orderBy(desc(releases.published_at), desc(releases.id))
      .limit(1)
      .get();
    if (!latest?.published || latest.issue) continue;
    const published =
      latest.visible && latest.visible > latest.published ? latest.visible : latest.published;
    const platforms = [
      ...new Set(
        db
          .select({ name: releaseAssets.name, size: releaseAssets.size })
          .from(releaseAssets)
          .where(and(eq(releaseAssets.withdrawn, false), eq(releaseAssets.release_id, latest.id)))
          .all()
          .filter((a) => a.size > 0 && isDownloadableAsset(a.name))
          .map((a) => classifyAsset(a.name).platform),
      ),
    ];
    if (!platforms.length) continue;
    {
      const member = claim(db, site.id, latest.id, published, platforms);
      if (!member) continue;
      active.push(site);
      const where = and(
        eq(m.id, member.id),
        eq(m.unsubscribe_key, member.unsubscribe_key!),
        eq(m.pending_release, latest.id),
        eq(m.attempts, member.attempts),
      );
      const base = 'https://' + site.domain;
      const subject = (site.name + ' 发布新稳定版 · ' + latest.tag)
        .replace(/[\r\n]/g, ' ')
        .slice(0, 120);
      const content = [
        subject,
        '',
        '查看更新说明与下载方式',
        base + '/releases/' + encodeURIComponent(latest.tag),
        '',
        '打开页面不会扣除下载次数。',
        '',
        '你订阅了本站的稳定版提醒。退订请访问',
        base + '/account#unsubscribe=' + member.unsubscribe_key,
      ].join('\n');
      let failure: ReturnType<typeof mailFailure> | undefined;
      try {
        await send(config, member.email, subject, content);
      } catch (error) {
        failure = mailFailure(error);
      }
      if (failure) stats.failed++;
      else stats.sent++;
      db.transaction((tx) => {
        const status = failure?.permanent ? 'bounced' : failure ? 'failed' : 'accepted';
        tx.insert(mailEvents)
          .values({
            site_id: site.id,
            member_id: member.id,
            release_id: latest.id,
            status,
            reason: failure?.reason,
          })
          .run();
        tx.update(m)
          .set(
            failure
              ? {
                  retry_at: new Date(
                    Date.now() + (member.attempts >= 4 ? 0 : 300000 * 2 ** (member.attempts - 1)),
                  ),
                  ...(failure.permanent ? { bounced_at: new Date() } : {}),
                }
              : {
                  notified_at: published,
                  notified_release: latest.id,
                  attempts: 0,
                  pending_release: null,
                  retry_at: null,
                },
          )
          .where(where)
          .run();
      });
    }
  }
  return stats;
}

// 仅存通用分类和状态码，SMTP 原文可能包含邮箱、验证码或其他敏感信息。
export function mailFailure(error: unknown) {
  const e = error as { responseCode?: number; response?: string; code?: string } | null;
  const code = Number(e?.responseCode);
  const permanent = code >= 500 && code < 600 && /\b5\.1\.[12]\b/.test(e?.response ?? '');
  return {
    permanent,
    reason: permanent
      ? '收件地址不存在'
      : Number.isInteger(code) && code >= 400 && code < 600
        ? 'SMTP ' + code
        : e?.code === 'ETIMEDOUT'
          ? '连接超时'
          : '发送失败',
  };
}
