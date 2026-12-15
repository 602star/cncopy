import nodemailer from 'nodemailer';
import { createLogger } from '@cncopy/shared';
import { SETTINGS_KEYS, inArray, settings } from '@cncopy/db';
import type { createDb } from '@cncopy/db';

const logger = createLogger('notify');

/**
 * 告警通知发送（统一出口，供 maintenance 巡检与 Alertmanager 桥接共用）。
 *
 * 支持多渠道并发发送：Webhook（钉钉 / 飞书 / 通用）、邮件（自建 SMTP）、Bark 推送。
 * 每个渠道由 settings 表独立配置开关 + 最低触发级别（minSeverity），未配置时跳过；
 * 单个渠道发送失败不阻塞其它渠道。
 */

export type WebhookType = 'dingtalk' | 'feishu' | 'generic' | '';

export type AlertSeverity = 'critical' | 'warning';

/** 严重级别排序权重（越高越严重）。 */
const SEVERITY_RANK: Record<AlertSeverity, number> = {
  warning: 0,
  critical: 1,
};

export interface AlertPayload {
  summary: string;
  severity: AlertSeverity;
  messages: string[];
}

export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean;
  /** 是否校验 TLS 证书（false = 忽略 SSL 错误，适配自签名证书）。 */
  rejectUnauthorized: boolean;
  user: string;
  pass: string;
  from: string;
  to: string[];
}

export interface BarkConfig {
  /** Bark 服务地址，官方 https://api.day.app 或自建 bark-server 根地址。 */
  server: string;
  /** 设备推送 Key。 */
  key: string;
  /** 分组（可选）。 */
  group?: string;
}

export interface NotifyConfig {
  webhook?: { type: WebhookType; url: string; minSeverity: string };
  email?: EmailConfig & { minSeverity: string };
  bark?: BarkConfig & { minSeverity: string };
}

export interface NotifyResult {
  delivered: string[];
  skipped: string[];
  failed: string[];
}

/**
 * 判定告警级别是否达到渠道的最低触发级别。
 * min 为空表示「全部级别」。
 */
export function meetsMinSeverity(severity: AlertSeverity, min: string | null | undefined): boolean {
  if (!min) return true;
  const minRank = SEVERITY_RANK[min as AlertSeverity];
  if (minRank === undefined) return true;
  return SEVERITY_RANK[severity] >= minRank;
}

/** 组装告警正文（纯文本，供各渠道复用）。 */
export function buildAlertText(payload: AlertPayload): string {
  return [payload.summary, ...payload.messages.map((m) => `- ${m}`)].join('\n');
}

/** 组装 Bark 推送地址（server 与 key 拼接）。 */
export function buildBarkUrl(server: string, key: string): string {
  return `${server.replace(/\/+$/, '')}/${key}`;
}

function buildWebhookBody(type: WebhookType, payload: AlertPayload): Record<string, unknown> {
  const text = buildAlertText(payload);
  if (type === 'dingtalk') {
    return { msgtype: 'text', text: { content: text } };
  }
  if (type === 'feishu') {
    return { msg_type: 'text', content: { text } };
  }
  // 通用 webhook：透传结构化 payload
  return { summary: payload.summary, severity: payload.severity, messages: payload.messages };
}

export async function sendWebhook(
  type: WebhookType,
  url: string,
  payload: AlertPayload,
): Promise<void> {
  const body = buildWebhookBody(type, payload);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`webhook delivery failed: status ${res.status}`);
  }
  logger.info('webhook delivered', { type });
}

export async function sendEmail(cfg: EmailConfig, payload: AlertPayload): Promise<void> {
  return sendSummary(cfg, payload, `[${payload.severity.toUpperCase()}] ${payload.summary}`);
}
export async function sendSummary(
  cfg: EmailConfig,
  payload: Pick<AlertPayload, 'messages' | 'summary'>,
  subject = payload.summary,
) {
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    tls: { rejectUnauthorized: cfg.rejectUnauthorized },
  });

  const text = [payload.summary, ...payload.messages.map((m) => '- ' + m)].join('\n');
  const html = [
    `<h3>${escapeHtml(payload.summary)}</h3>`,
    `<ul>${payload.messages.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul>`,
  ].join('');

  try {
    await transporter.sendMail({
      from: cfg.from,
      to: cfg.to.join(', '),
      subject,
      text,
      html,
    });
    logger.info('email delivered', { to: cfg.to.length });
  } finally {
    transporter.close();
  }
}

export async function sendBark(cfg: BarkConfig, payload: AlertPayload): Promise<void> {
  const url = buildBarkUrl(cfg.server, cfg.key);
  const body: Record<string, unknown> = {
    title: payload.summary,
    body: buildAlertText(payload),
    // critical 用 timeSensitive（绕过勿扰、持续提醒），warning 用 active。
    level: payload.severity === 'critical' ? 'timeSensitive' : 'active',
  };
  if (cfg.group) body.group = cfg.group;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`bark delivery failed: status ${res.status}`);
  }
  logger.info('bark delivered');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/**
 * 向所有已配置渠道并发发送同一告警；每个渠道独立容错。
 */
export async function notifyAll(cfg: NotifyConfig, payload: AlertPayload): Promise<NotifyResult> {
  const result: NotifyResult = { delivered: [], skipped: [], failed: [] };

  const tasks: Array<{ channel: string; run: () => Promise<void>; min: string }> = [];

  if (cfg.webhook?.url) {
    tasks.push({
      channel: 'webhook',
      min: cfg.webhook.minSeverity,
      run: () => sendWebhook(cfg.webhook!.type, cfg.webhook!.url, payload),
    });
  }
  if (cfg.email && cfg.email.host && cfg.email.to.length > 0) {
    tasks.push({
      channel: 'email',
      min: cfg.email.minSeverity,
      run: () => sendEmail(cfg.email!, payload),
    });
  }
  if (cfg.bark?.key) {
    tasks.push({
      channel: 'bark',
      min: cfg.bark.minSeverity,
      run: () => sendBark(cfg.bark!, payload),
    });
  }

  await Promise.all(
    tasks.map(async (t) => {
      if (!meetsMinSeverity(payload.severity, t.min)) {
        result.skipped.push(t.channel);
        return;
      }
      try {
        await t.run();
        result.delivered.push(t.channel);
      } catch (err) {
        logger.warn('notify channel failed', { channel: t.channel, error: String(err) });
        result.failed.push(t.channel);
      }
    }),
  );

  return result;
}

// ---- 从 settings 表读取渠道配置 ----

type Db = ReturnType<typeof createDb>;

function isTruthy(v: string | null | undefined): boolean {
  return v === 'true' || v === '1' || v === 'on' || v === 'yes';
}

function splitCsv(v: string | null | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const NOTIFY_SETTING_KEYS = [
  SETTINGS_KEYS.ALERT_WEBHOOK_TYPE,
  SETTINGS_KEYS.ALERT_WEBHOOK_URL,
  SETTINGS_KEYS.ALERT_WEBHOOK_MIN_SEVERITY,
  SETTINGS_KEYS.ALERT_EMAIL_ENABLED,
  SETTINGS_KEYS.ALERT_EMAIL_SMTP_HOST,
  SETTINGS_KEYS.ALERT_EMAIL_SMTP_PORT,
  SETTINGS_KEYS.ALERT_EMAIL_SMTP_SECURE,
  SETTINGS_KEYS.ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED,
  SETTINGS_KEYS.ALERT_EMAIL_USER,
  SETTINGS_KEYS.ALERT_EMAIL_PASS,
  SETTINGS_KEYS.ALERT_EMAIL_FROM,
  SETTINGS_KEYS.ALERT_EMAIL_TO,
  SETTINGS_KEYS.ALERT_EMAIL_MIN_SEVERITY,
  SETTINGS_KEYS.ALERT_BARK_ENABLED,
  SETTINGS_KEYS.ALERT_BARK_SERVER,
  SETTINGS_KEYS.ALERT_BARK_KEY,
  SETTINGS_KEYS.ALERT_BARK_GROUP,
  SETTINGS_KEYS.ALERT_BARK_MIN_SEVERITY,
] as const;

/**
 * 从 settings 表一次性批量读取所有通知渠道配置（Webhook / 邮件 / Bark），消除 18 次 N+1 查询。
 * 仅返回已启用且字段齐全的渠道。
 */
export async function readNotifyConfig(db: Db): Promise<NotifyConfig> {
  let rows: Array<{ key: string; value: string }>;
  try {
    rows = await db
      .select({ key: settings.key, value: settings.value })
      .from(settings)
      .where(inArray(settings.key, [...NOTIFY_SETTING_KEYS]));
  } catch {
    return {}; // settings 表不存在（测试内存库）
  }
  const map = new Map<string, string>();
  for (const r of rows) {
    if (r.value) map.set(r.key, r.value);
  }
  const get = (key: string): string | null => map.get(key) ?? null;

  const cfg: NotifyConfig = {};

  const webhookType = (get(SETTINGS_KEYS.ALERT_WEBHOOK_TYPE) ?? '') as WebhookType;
  const webhookUrl = get(SETTINGS_KEYS.ALERT_WEBHOOK_URL) ?? '';
  if (webhookUrl) {
    cfg.webhook = {
      type: webhookType,
      url: webhookUrl,
      minSeverity: get(SETTINGS_KEYS.ALERT_WEBHOOK_MIN_SEVERITY) ?? '',
    };
  }

  const emailEnabled = isTruthy(get(SETTINGS_KEYS.ALERT_EMAIL_ENABLED));
  const emailHost = get(SETTINGS_KEYS.ALERT_EMAIL_SMTP_HOST) ?? '';
  const emailTo = splitCsv(get(SETTINGS_KEYS.ALERT_EMAIL_TO));
  if (emailEnabled && emailHost && emailTo.length > 0) {
    const port = Number(get(SETTINGS_KEYS.ALERT_EMAIL_SMTP_PORT) ?? '') || 587;
    cfg.email = {
      host: emailHost,
      port,
      secure: isTruthy(get(SETTINGS_KEYS.ALERT_EMAIL_SMTP_SECURE)),
      // 默认校验证书（安全）；勾选「忽略 SSL 错误」时写入 false。
      rejectUnauthorized: isTruthy(
        get(SETTINGS_KEYS.ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED) ?? 'true',
      ),
      user: get(SETTINGS_KEYS.ALERT_EMAIL_USER) ?? '',
      pass: get(SETTINGS_KEYS.ALERT_EMAIL_PASS) ?? '',
      from: get(SETTINGS_KEYS.ALERT_EMAIL_FROM) ?? '',
      to: emailTo,
      minSeverity: get(SETTINGS_KEYS.ALERT_EMAIL_MIN_SEVERITY) ?? '',
    };
  }

  const barkEnabled = isTruthy(get(SETTINGS_KEYS.ALERT_BARK_ENABLED));
  const barkKey = get(SETTINGS_KEYS.ALERT_BARK_KEY) ?? '';
  if (barkEnabled && barkKey) {
    cfg.bark = {
      server: get(SETTINGS_KEYS.ALERT_BARK_SERVER) ?? 'https://api.day.app',
      key: barkKey,
      group: get(SETTINGS_KEYS.ALERT_BARK_GROUP) || undefined,
      minSeverity: get(SETTINGS_KEYS.ALERT_BARK_MIN_SEVERITY) ?? '',
    };
  }

  return cfg;
}

/** 是否存在任一已配置渠道。 */
export function hasAnyChannel(cfg: NotifyConfig): boolean {
  return Boolean(cfg.webhook || cfg.email || cfg.bark);
}
