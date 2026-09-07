import { createLogger } from '@cncopy/shared';
import { notifyAll, readNotifyConfig, hasAnyChannel } from '@cncopy/services';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const logger = createLogger('alert-test');

/**
 * POST /api/alerts/test — 测试发送告警通知。
 *
 * 读取 settings 表当前已配置的渠道（Webhook / 邮件 / Bark），向全部渠道
 * 各发送一条测试通知，返回每个渠道的投递结果。severity 固定为 critical，
 * 以覆盖所有渠道的 minSeverity 过滤（否则只触发 warning 的渠道会被跳过）。
 */
export const POST = defineApi({
  handler: async ({ db }) => {
    const cfg = await readNotifyConfig(db);
    if (!hasAnyChannel(cfg)) {
      return err('no_channel', 400, { message: '尚未配置任何通知渠道，请先填写并保存下方配置' });
    }

    const result = await notifyAll(cfg, {
      summary: 'CnCopy 平台通知测试',
      severity: 'critical',
      messages: [`这是一条测试通知，发送时间：${new Date().toLocaleString('zh-CN')}`],
    });

    logger.info('alert test dispatched', { ...result });

    return ok(result);
  },
});
