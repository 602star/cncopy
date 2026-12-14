import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import { updateAlerts, type AlertEvent } from '@cncopy/services';
import { createLogger } from '@cncopy/shared';
import { getPool } from '@/lib/db';

export const runtime = 'nodejs';

const logger = createLogger('alertmanager-hook');

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Alertmanager → 应用通知桥接端点。
 *
 * 接收 Prometheus/Alertmanager 的标准 webhook v4 JSON，转成统一 AlertPayload，
 * 复用与 maintenance 巡检相同的渠道配置（Webhook + 邮件 + Bark）并发发送，
 * 实现「指标层告警」与「业务巡检告警」通知出口归一。
 *
 * 鉴权：需配置 ALERTMANAGER_WEBHOOK_TOKEN 并在 alertmanager.yml 的
 * webhook_configs.http_config.authorization 携带 `Bearer <token>`；
 * 生产环境未配置时默认拒绝（fail-closed），除非显式设置
 * ALERTMANAGER_WEBHOOK_ALLOW_UNAUTHENTICATED=1。
 */
interface AmAlert {
  fingerprint?: string;
  status?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
}

export async function POST(request: Request): Promise<NextResponse> {
  const hookToken = (process.env.ALERTMANAGER_WEBHOOK_TOKEN ?? '').trim();
  if (hookToken) {
    const auth = request.headers.get('authorization') ?? '';
    if (!safeEqual(auth, `Bearer ${hookToken}`)) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
  } else if (
    process.env.NODE_ENV === 'production' &&
    process.env.ALERTMANAGER_WEBHOOK_ALLOW_UNAUTHENTICATED !== '1'
  ) {
    return NextResponse.json({ error: 'webhook_token_not_configured' }, { status: 503 });
  }

  const body = (await request.json().catch(() => null)) as { alerts?: AmAlert[] } | null;
  const alerts = body?.alerts;
  if (!Array.isArray(alerts)) {
    return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  }

  const relevant = alerts.filter((a) => a?.status === 'firing' || a?.status === 'resolved');
  if (relevant.length === 0) {
    return NextResponse.json({ ok: true, handled: 0 });
  }

  if (relevant.length > 500)
    return NextResponse.json({ error: 'too_many_alerts' }, { status: 400 });
  const events: AlertEvent[] = relevant.map((a) => {
    const summary = String(a.annotations?.summary || a.labels?.alertname || '监控告警').slice(
      0,
      256,
    );
    const description = String(a.annotations?.description ?? '').slice(0, 2048);
    const labels = Object.entries(a.labels ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const identity = a.fingerprint || (labels.length ? JSON.stringify(labels) : summary);
    return {
      key: createHash('sha256').update(String(identity)).digest('hex'),
      summary,
      message: description ? summary + ' · ' + description : summary,
      severity: a.labels?.severity === 'critical' ? 'critical' : 'warning',
      resolved: a.status === 'resolved',
    };
  });
  const res = await updateAlerts(createDb(getPool()), 'monitor', events);
  logger.info('alertmanager hook dispatched', { handled: relevant.length, ...res });

  return NextResponse.json({ ok: true, handled: relevant.length, ...res });
}
