import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import {
  notifyAll,
  readNotifyConfig,
  hasAnyChannel,
  type AlertPayload,
  type AlertSeverity,
} from '@cncopy/services';
import { createLogger } from '@cncopy/shared';
import { getPool } from '@/lib/db';

export const runtime = 'nodejs';

const logger = createLogger('alertmanager-hook');

/**
 * Alertmanager → 应用通知桥接端点。
 *
 * 接收 Prometheus/Alertmanager 的标准 webhook v4 JSON，转成统一 AlertPayload，
 * 复用与 maintenance 巡检相同的渠道配置（Webhook + 邮件 + Bark）并发发送，
 * 实现「指标层告警」与「业务巡检告警」通知出口归一。
 *
 * 鉴权：可选共享密钥。设置 ALERTMANAGER_WEBHOOK_TOKEN 后，需在 alertmanager.yml
 * 的 webhook_configs.http_config.authorization 携带 `Bearer <token>`；未设置则
 * 视为内网可信（与 admin 同网络）。本端点不走 admin 会话鉴权。
 */
const HOOK_TOKEN = process.env.ALERTMANAGER_WEBHOOK_TOKEN ?? '';

interface AmAlert {
  status?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}

export async function POST(request: Request): Promise<NextResponse> {
  if (HOOK_TOKEN) {
    const auth = request.headers.get('authorization') ?? '';
    if (auth !== `Bearer ${HOOK_TOKEN}`) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
  }

  const body = (await request.json().catch(() => null)) as { alerts?: AmAlert[] } | null;
  const alerts = body?.alerts;
  if (!Array.isArray(alerts)) {
    return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  }

  const relevant = alerts.filter((a) => a.status === 'firing' || a.status === 'resolved');
  if (relevant.length === 0) {
    return NextResponse.json({ ok: true, handled: 0 });
  }

  const messages: string[] = [];
  let severity: AlertSeverity = 'warning';
  for (const a of relevant) {
    const sev = a.labels?.severity === 'critical' ? 'critical' : 'warning';
    if (sev === 'critical') severity = 'critical';
    const summary = a.annotations?.summary ?? a.labels?.alertname ?? '告警';
    const desc = a.annotations?.description ?? '';
    const prefix = a.status === 'resolved' ? '[已恢复] ' : '';
    messages.push(`${prefix}${summary}${desc ? `：${desc}` : ''}`);
  }

  const db = createDb(getPool());
  const cfg = await readNotifyConfig(db);
  if (!hasAnyChannel(cfg)) {
    return NextResponse.json({ ok: true, handled: relevant.length, note: 'no channel configured' });
  }

  const payload: AlertPayload = { summary: 'CnCopy 平台告警（监控）', severity, messages };
  const res = await notifyAll(cfg, payload);
  logger.info('alertmanager hook dispatched', { severity, handled: relevant.length, ...res });

  return NextResponse.json({ ok: true, handled: relevant.length, ...res });
}
