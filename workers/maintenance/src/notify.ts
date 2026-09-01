import { createLogger } from '@cncopy/shared';

const logger = createLogger('notify');

/**
 * 告警通知发送（V2）。
 *
 * 支持钉钉 / 飞书 / 通用 Webhook 三种格式；由 settings 表的
 * alert.webhook_type / alert.webhook_url 驱动，未配置时上层跳过。
 */

export type WebhookType = 'dingtalk' | 'feishu' | 'generic' | '';

export interface AlertPayload {
  summary: string;
  messages: string[];
}

function buildBody(type: WebhookType, payload: AlertPayload): Record<string, unknown> {
  const text = [payload.summary, ...payload.messages.map((m) => `- ${m}`)].join('\n');
  if (type === 'dingtalk') {
    return { msgtype: 'text', text: { content: text } };
  }
  if (type === 'feishu') {
    return { msg_type: 'text', content: { text } };
  }
  // 通用 webhook：透传结构化 payload
  return { summary: payload.summary, messages: payload.messages };
}

export async function sendWebhook(
  type: WebhookType,
  url: string,
  payload: AlertPayload,
): Promise<void> {
  const body = buildBody(type, payload);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    logger.warn('webhook delivery failed', { type, status: res.status });
  } else {
    logger.info('webhook delivered', { type });
  }
}
