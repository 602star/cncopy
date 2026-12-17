import {
  and,
  desc,
  eq,
  inArray,
  like,
  lt,
  obsAlertStates as states,
  or,
  settings,
  SETTINGS_KEYS,
  type Db,
} from '@cncopy/db';
import {
  hasAnyChannel,
  notifyAll,
  readNotifyConfig,
  type AlertSeverity,
  type NotifyResult,
} from './notify';

export interface AlertEvent {
  key: string;
  summary: string;
  message: string;
  severity: AlertSeverity;
  resolved?: boolean;
}
type Source = 'platform' | 'monitor';
const cooldown = 30 * 60_000;

export function notificationsEnabled(db: Db) {
  const row = db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SETTINGS_KEYS.ALERT_ENABLED))
    .get();
  return ['true', '1', 'on', 'yes'].includes(row?.value ?? '');
}

// 平台巡检是全量快照，Alertmanager 只推送本次分组的变化，两者的恢复逻辑不同。
export async function updateAlerts(
  db: Db,
  source: Source,
  events: AlertEvent[],
  now = new Date(),
  send = notifyAll,
  snapshot = source === 'platform',
) {
  const incoming = new Map(events.map((e) => [source + ':' + e.key, e]));
  const pending = new Map<string, AlertEvent>();
  const result: NotifyResult = { delivered: [], skipped: [], failed: [] };
  db.transaction((tx) => {
    if (snapshot && source === 'platform') {
      tx.delete(states)
        .where(
          and(
            eq(states.status, 'resolved'),
            lt(states.resolved_at, new Date(now.getTime() - 30 * 86400_000)),
          ),
        )
        .run();
      // 旧版本只维护一个汇总状态，切换到逐项跟踪后不再参与通知。
      tx.update(states)
        .set({ status: 'resolved', resolved_at: now, updated_at: now })
        .where(and(eq(states.fingerprint, 'platform-alert-bundle'), eq(states.status, 'firing')))
        .run();
    }
    const known = tx
      .select()
      .from(states)
      .where(
        or(
          snapshot && source === 'platform'
            ? and(like(states.fingerprint, 'platform:%'), eq(states.status, 'firing'))
            : undefined,
          inArray(states.fingerprint, [...incoming.keys()]),
        ),
      )
      .all();
    const previous = new Map(known.map((row) => [row.fingerprint, row]));
    if (snapshot && source === 'platform') {
      for (const row of known) {
        if (!incoming.has(row.fingerprint))
          incoming.set(row.fingerprint, {
            key: row.fingerprint,
            summary: row.summary,
            message: row.summary,
            severity: row.severity === 'critical' ? 'critical' : 'warning',
            resolved: true,
          });
      }
    }
    for (const [fingerprint, event] of incoming) {
      const prior = previous.get(fingerprint);
      const active = prior?.status === 'firing';
      if (event.resolved && !active) continue;
      // 授权按阶段去重，进入新阶段时清空旧的发送时间，以便通知失败后下一轮重试。
      const staged = source === 'platform' && event.key.startsWith('authorization:');
      const changedStage = staged && !event.resolved && event.summary !== prior?.summary;
      const fields = {
        status: event.resolved ? 'resolved' : 'firing',
        summary: event.summary,
        severity: event.severity,
        messages_json:
          event.resolved && prior ? prior.messages_json : JSON.stringify([event.message]),
        first_fired_at: active ? prior.first_fired_at : now,
        last_fired_at: event.resolved && prior ? prior.last_fired_at : now,
        resolved_at: event.resolved ? now : null,
        last_notified_at: active && !changedStage ? prior.last_notified_at : null,
        dedupe_count: active ? prior.dedupe_count + (event.resolved ? 0 : 1) : 1,
        updated_at: now,
      };
      tx.insert(states)
        .values({ fingerprint, ...fields })
        .onConflictDoUpdate({ target: states.fingerprint, set: fields })
        .run();
      const last = fields.last_notified_at;
      if (
        event.resolved
          ? !!last
          : !last ||
            (!staged && now.getTime() - last.getTime() >= cooldown) ||
            (prior?.severity === 'warning' && event.severity === 'critical')
      ) {
        pending.set(fingerprint, event);
      }
    }
  });
  if (!pending.size || !notificationsEnabled(db)) return result;
  const config = await readNotifyConfig(db);
  if (!hasAnyChannel(config)) return result;
  // 按级别分组，避免普通告警随严重告警一起发给只订阅严重级别的渠道。
  for (const severity of ['critical', 'warning'] as const) {
    const batch = [...pending].filter(([, event]) => event.severity === severity);
    if (!batch.length) continue;
    const sent = await send(config, {
      summary: source === 'platform' ? 'CnCopy 平台巡检' : 'CnCopy 监控告警',
      severity,
      messages: batch.map(([, event]) =>
        event.resolved ? '[已恢复] ' + event.summary : event.message,
      ),
    });
    for (const key of ['delivered', 'skipped', 'failed'] as const) result[key].push(...sent[key]);
    if (sent.delivered.length) {
      db.update(states)
        .set({ last_notified_at: now })
        .where(
          and(
            inArray(
              states.fingerprint,
              batch.map(([key]) => key),
            ),
            eq(states.updated_at, now),
          ),
        )
        .run();
    }
  }
  return result;
}

// 就地复查仅解除该项目的下载告警，保留原有的恢复通知逻辑。
export async function resolveReleaseAlert(db: Db, projectId: number) {
  const key = 'release:' + projectId;
  const row = db.select().from(states)
    .where(and(eq(states.fingerprint, 'platform:' + key), eq(states.status, 'firing'))).get();
  if (!row) return;
  await updateAlerts(db, 'platform', [{
    key, summary: row.summary, message: row.summary, resolved: true,
    severity: row.severity === 'critical' ? 'critical' : 'warning',
  }], new Date(), notifyAll, false);
}

export function readAlertCenter(db: Db) {
  const active = db
    .select()
    .from(states)
    .where(eq(states.status, 'firing'))
    .orderBy(states.severity, desc(states.updated_at))
    .all();
  const recent = db
    .select()
    .from(states)
    .where(eq(states.status, 'resolved'))
    .orderBy(desc(states.resolved_at))
    .limit(100)
    .all();
  const alerts = [...active, ...recent].map(({ messages_json, ...row }) => {
    let detail = row.summary;
    try {
      const parts: unknown = JSON.parse(messages_json);
      if (Array.isArray(parts)) detail = parts.join(' · ') || detail;
    } catch {
      /* 兼容旧格式 */
    }
    return {
      ...row,
      detail,
      source: row.fingerprint.startsWith('monitor:') ? 'monitor' : 'platform',
    };
  });
  return { alerts, enabled: notificationsEnabled(db) };
}
