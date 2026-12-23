import { z } from 'zod';
import { redeemCodes, sql, SETTINGS_KEYS, SENSITIVE_SETTING_KEYS } from '@cncopy/db';
import { normalizeHostname } from '@cncopy/shared';
import { buildAdminHostAllowlist } from '@/lib/admin-host';
import { writeAudit } from '@/lib/audit';
import { getAllSettings, getSetting, setSettings } from '@/lib/settings';
import { rescheduleProjects } from '@/lib/sync-runner';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const ALL_KEYS = new Set<string>(Object.values(SETTINGS_KEYS));
const SENSITIVE = new Set<string>(SENSITIVE_SETTING_KEYS);
const PASSWORD_KEY = SETTINGS_KEYS.PASSWORD_HASH;
/** 敏感字段：提交空字符串表示「保持不变」（避免用空值覆盖已保存的密钥）。 */
const KEEP_ON_EMPTY_KEYS = new Set<string>([
  SETTINGS_KEYS.ALERT_WEBHOOK_URL,
  SETTINGS_KEYS.ALERT_EMAIL_PASS,
  SETTINGS_KEYS.ALERT_BARK_KEY,
  SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SECRET_KEY,
  SETTINGS_KEYS.SYNC_GITHUB_TOKEN_PUBLIC,
  SETTINGS_KEYS.AI_OPENAI_API_KEY,
]);

/** 敏感值脱敏返回（密码哈希 / Webhook URL 置空）。 */
function mask(entries: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    out[k] = SENSITIVE.has(k) ? '' : v;
  }
  return out;
}

const putBodySchema = z.object({
  settings: z.record(z.string(), z.string()),
});

/** GET — 读取全部设置（敏感项脱敏）。 */
export const GET = defineApi({
  handler: async ({ db }) => {
    const entries = await getAllSettings();
    const bound =
      db
        .select({ n: sql<number>`count(distinct ${redeemCodes.member_id})` })
        .from(redeemCodes)
        .get()?.n ?? 0;
    return ok({ bound, settings: mask(entries) });
  },
});
/**
 * PUT — 批量更新设置。
 *  - 密码哈希必须走 /api/settings/password，此处忽略；
 *  - 敏感字段（webhook_url / email_pass / bark_key）传空字符串表示「保持不变」；
 *  - 其余键按原值写入；未知键拒绝。
 */
export const PUT = defineApi({
  handler: async ({ request, ip }) => {
    const body = await request.json().catch(() => null);
    const parsed = putBodySchema.safeParse(body);
    if (!parsed.success) {
      return err('validation_failed', 400, { message: '设置格式不正确' });
    }

    const entries = parsed.data.settings;
    const hour=entries[SETTINGS_KEYS.DAILY_HOUR]
    if(hour!==undefined&&!/^(off|[0-9]|1[0-9]|2[0-3])$/.test(hour))return err('invalid_time',400,{message:'日报小时应为 0 至 23'})
    const hours = entries[SETTINGS_KEYS.FULL_BACKUP_INTERVAL_HOURS];
    if (hours !== undefined && (!Number.isSafeInteger(Number(hours)) || Number(hours) < 1)) {
      return err('validation_failed', 400, { message: '完整备份间隔必须为正整数小时' });
    }
    const full = entries[SETTINGS_KEYS.FULL_BACKUP_ENABLED];
    if (full !== undefined && !['true', 'false'].includes(full)) {
      return err('validation_failed', 400, { message: '完整备份开关无效' });
    }
    const hostAllowlistEnabled = entries[SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST_ENABLED];
    if (hostAllowlistEnabled !== undefined && !['true', 'false'].includes(hostAllowlistEnabled)) {
      return err('validation_failed', 400, { message: '后台 Host 白名单开关无效' });
    }
    const demoSiteEnabled = entries[SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED];
    if (demoSiteEnabled !== undefined && !['true', 'false'].includes(demoSiteEnabled)) {
      return err('validation_failed', 400, { message: 'Web 示范测试站开关无效' });
    }
    const obsInterval = entries[SETTINGS_KEYS.OBSERVABILITY_SAMPLE_INTERVAL_MINUTES];
    if (
      obsInterval !== undefined &&
      (!Number.isSafeInteger(Number(obsInterval)) || Number(obsInterval) < 1 || Number(obsInterval) > 60)
    ) {
      return err('validation_failed', 400, { message: '运行监控采样间隔必须为 1 至 60 分钟的整数' });
    }
    const obsRetention = entries[SETTINGS_KEYS.OBSERVABILITY_RETENTION_DAYS];
    if (
      obsRetention !== undefined &&
      (!Number.isSafeInteger(Number(obsRetention)) || Number(obsRetention) < 1 || Number(obsRetention) > 365)
    ) {
      return err('validation_failed', 400, { message: '运行监控指标保留天数必须为 1 至 365 天的整数' });
    }
    const obsProcess = entries[SETTINGS_KEYS.OBSERVABILITY_DEFAULT_PROCESS];
    if (obsProcess !== undefined && !['admin', 'web', 'both'].includes(obsProcess)) {
      return err('validation_failed', 400, { message: '默认监控进程视角无效' });
    }
    const pvRetention = entries[SETTINGS_KEYS.PAGE_VIEW_RETENTION_DAYS];
    if (
      pvRetention !== undefined &&
      (!Number.isSafeInteger(Number(pvRetention)) || Number(pvRetention) < 1 || Number(pvRetention) > 365)
    ) {
      return err('validation_failed', 400, { message: '访问分析日志留存天数必须为 1 至 365 天的整数' });
    }
    const indexNowKey = entries[SETTINGS_KEYS.SEO_INDEXNOW_KEY];
    if (indexNowKey !== undefined && indexNowKey.trim() !== '' && !/^[A-Za-z0-9-]{8,128}$/.test(indexNowKey.trim())) {
      return err('validation_failed', 400, { message: 'IndexNow Key 必须为 8 至 128 位字母、数字或连字符' });
    }
    const uploadMaxMb = entries[SETTINGS_KEYS.UPLOAD_MAX_MB];
    if (
      uploadMaxMb !== undefined &&
      (!Number.isSafeInteger(Number(uploadMaxMb)) || Number(uploadMaxMb) < 1 || Number(uploadMaxMb) > 102400)
    ) {
      return err('validation_failed', 400, { message: '单文件上传上限必须为 1 至 102400 MB 的整数' });
    }
    const backupImportMaxMb = entries[SETTINGS_KEYS.BACKUP_IMPORT_MAX_MB];
    if (
      backupImportMaxMb !== undefined &&
      (!Number.isSafeInteger(Number(backupImportMaxMb)) || Number(backupImportMaxMb) < 1 || Number(backupImportMaxMb) > 20480)
    ) {
      return err('validation_failed', 400, { message: '备份导入上限必须为 1 至 20480 MB 的整数' });
    }
    const updateChannel = entries[SETTINGS_KEYS.UPDATE_CHANNEL];
    if (updateChannel !== undefined && !['stable', 'prerelease'].includes(updateChannel)) {
      return err('validation_failed', 400, { message: '系统更新通道仅支持 stable 或 prerelease' });
    }
    const updateKeep = entries[SETTINGS_KEYS.UPDATE_KEEP_RELEASES];
    if (
      updateKeep !== undefined &&
      (!Number.isSafeInteger(Number(updateKeep)) || Number(updateKeep) < 2 || Number(updateKeep) > 20)
    ) {
      return err('validation_failed', 400, { message: '更新保留版本数必须为 2 至 20 的整数' });
    }
    const adminWebOrigin = entries[SETTINGS_KEYS.ADMIN_WEB_ORIGIN];
    if (adminWebOrigin !== undefined && adminWebOrigin.trim() !== '') {
      try {
        const parsedOrigin = new URL(adminWebOrigin.trim());
        if (!['http:', 'https:'].includes(parsedOrigin.protocol)) {
          return err('validation_failed', 400, { message: '前台固定源地址必须以 http:// 或 https:// 开头' });
        }
      } catch {
        return err('validation_failed', 400, { message: '前台固定源地址格式不正确' });
      }
    }
    const unknown = Object.keys(entries).filter((k) => !ALL_KEYS.has(k));
    if (unknown.length > 0) {
      return err('validation_failed', 400, { message: `未知设置项: ${unknown.join(', ')}` });
    }

    // 防止误锁自己：开启 Host 白名单（或在开启状态下修改列表）时，要求当前访问的 Host 仍在白名单中。
    const effectiveAllowlistEnabled =
      hostAllowlistEnabled !== undefined
        ? hostAllowlistEnabled === 'true'
        : (await getSetting(SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST_ENABLED)) === 'true';
    if (
      effectiveAllowlistEnabled &&
      (hostAllowlistEnabled !== undefined || entries[SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST] !== undefined)
    ) {
      const currentHost = normalizeHostname(request.headers.get('host'));
      const nextHosts =
        entries[SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST] ??
        (await getSetting(SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST));
      if (currentHost && !buildAdminHostAllowlist(nextHosts).has(currentHost)) {
        return err('validation_failed', 400, {
          message: `启用 Host 白名单前，请先将当前访问地址（${currentHost}）加入白名单，避免保存后无法访问后台`,
        });
      }
    }

    const toWrite: Record<string, string> = {};
    for (const [k, v] of Object.entries(entries)) {
      if (k === PASSWORD_KEY) continue;
      if (KEEP_ON_EMPTY_KEYS.has(k) && v === '') continue;
      toWrite[k] = v;
    }

    // 自动同步间隔变更：写入前记录旧值，写入后重排 next_sync_at，使新间隔立即生效。
    const syncKey = SETTINGS_KEYS.SYNC_INTERVAL_HOURS;
    const prevSyncInterval = toWrite[syncKey] !== undefined ? await getSetting(syncKey) : undefined;

    if (Object.keys(toWrite).length > 0) {
      await setSettings(toWrite);
    }

    if (toWrite[syncKey] !== undefined && toWrite[syncKey] !== prevSyncInterval) {
      const hours = Number(toWrite[syncKey]);
      if (Number.isFinite(hours) && hours > 0) {
        await rescheduleProjects(hours);
      }
    }

    await writeAudit({
      action: 'settings.update',
      entity_type: 'system',
      ip,
      after: mask(toWrite),
    });
    return ok({ ok: true });
  },
});
