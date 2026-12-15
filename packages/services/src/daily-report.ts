import {
  type Db,
  eq,
  sql,
  and,
  ne,
  isNotNull,
  or,
  like,
  count,
  downloadSessions as sessions,
  downloadEvents as events,
  downloadTickets as tickets,
  redeemBatches,
  redeemCodes,
  members,
  downloadFeedback,
  obsAlertStates,
  dailyReports as reports,
  settings,
  SETTINGS_KEYS,
} from '@cncopy/db';
import { readNotifyConfig, sendSummary } from './notify';
const hour = 3600000;
export function yesterday(now = new Date()) {
  return new Date(+now - 16 * hour).toISOString().slice(0, 10);
}
export function dailySummary(db: Db, day = yesterday()) {
  const start = Date.parse(day + 'T00:00:00+08:00') / 1000;
  const during = (column: Parameters<typeof eq>[0]) =>
    sql`${column} >= ${start} and ${column} < ${start + 86400}`;
  const downloads = db
    .select({ n: count() })
    .from(sessions)
    .where(and(during(sessions.created_at), eq(sessions.outcome, 'success')))
    .get()!.n;
  const failures = db
    .select({ n: count() })
    .from(sessions)
    .where(and(during(sessions.created_at), ne(sessions.outcome, 'success')))
    .get()!.n;
  const clicks = db
    .select({ n: count() })
    .from(events)
    .where(
      and(
        during(events.created_at),
        or(eq(events.channel, 'github'), like(events.channel, 'pan:%')),
      ),
    )
    .get()!.n;
  const joined = db.select({ n: count() }).from(members).where(during(members.created_at)).get()!.n;
  const channels = db
    .select({ channel: redeemBatches.sales_channel, n: count() })
    .from(tickets)
    .leftJoin(redeemCodes, eq(tickets.code_id, redeemCodes.id))
    .leftJoin(redeemBatches, eq(redeemCodes.batch_id, redeemBatches.id))
    .where(and(during(tickets.created_at), isNotNull(tickets.code_id)))
    .groupBy(redeemBatches.sales_channel)
    .orderBy(redeemBatches.sales_channel)
    .all();
  const alerts = db
    .select({ n: count() })
    .from(obsAlertStates)
    .where(during(obsAlertStates.first_fired_at))
    .get()!.n;
  const feedback = db
    .select({ n: count() })
    .from(downloadFeedback)
    .where(during(downloadFeedback.updated_at))
    .get()!.n;
  return [
    `直连成功请求 ${downloads} 次，外部下载跳转 ${clicks} 次`,
    `新增会员 ${joined} 人，兑换签发 ${channels.reduce((sum, c) => sum + c.n, 0)} 次`,
    '销售渠道（按兑换次数，无实收金额） ' +
      (channels.map((c) => (c.channel || '未标注') + ' ' + c.n + ' 次').join('、') || '暂无兑换'),
    `直连异常 ${failures} 次，新增告警 ${alerts} 项，更新的下载反馈 ${feedback} 项`,
  ];
}
export async function sendDailyReport(db: Db, now = new Date(), send = sendSummary) {
  const value = db
    .select()
    .from(settings)
    .where(eq(settings.key, SETTINGS_KEYS.DAILY_HOUR))
    .get()?.value;
  if (
    !value ||
    !/^([0-9]|1[0-9]|2[0-3])$/.test(value) ||
    new Date(+now + 8 * hour).getUTCHours() < Number(value)
  )
    return 0;
  const day = yesterday(now);
  const email = (await readNotifyConfig(db)).email;
  if (!email) throw new Error('运营日报需要启用管理员邮件并配置收件人');
  const job = db.transaction(
    (tx) => {
      const existing = tx.select().from(reports).where(eq(reports.day, day)).get();
      if (
        existing &&
        (existing.state === 'sent' ||
          existing.attempts >= 4 ||
          +now - +existing.updated_at < 600000)
      )
        return null;
      const row = {
        day,
        state: 'sending' as const,
        payload: existing?.payload ?? dailySummary(db, day),
        updated_at: now,
        attempts: (existing?.attempts ?? 0) + 1,
      };
      tx.insert(reports).values(row).onConflictDoUpdate({ target: reports.day, set: row }).run();
      return row;
    },
    { behavior: 'immediate' },
  );
  if (!job) return 0;
  const finish = (state: 'sent' | 'failed') =>
    db
      .update(reports)
      .set({ state })
      .where(and(eq(reports.day, day), eq(reports.attempts, job.attempts)))
      .run();
  try {
    await send(email, { summary: '运营日报 · ' + day + '（北京时间）', messages: job.payload });
  } catch (error) {
    finish('failed');
    throw error;
  }
  finish('sent');
  return 1;
}
