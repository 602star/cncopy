/**
 * 系统设置键与默认值（V2）。
 *
 * 键名统一前缀（auth/backup/alert/audit），值以字符串存于 settings 表，
 * 由 admin 在线读写；未写入时以 DEFAULT_SETTINGS 作为回退。
 */

export const SETTINGS_KEYS = {
  /** 登录失败锁定阈值（连续失败次数达到即锁定）。 */
  LOGIN_MAX_ATTEMPTS: 'auth.login_max_attempts',
  /** 锁定时长（分钟）。 */
  LOGIN_LOCKOUT_MINUTES: 'auth.login_lockout_minutes',
  /** 会话有效期（小时）。 */
  SESSION_TTL_HOURS: 'auth.session_ttl_hours',
  /** 定时备份开关。 */
  BACKUP_ENABLED: 'backup.enabled',
  /** 备份间隔（小时）。 */
  BACKUP_INTERVAL_HOURS: 'backup.interval_hours',
  /** 快照保留天数。 */
  BACKUP_RETENTION_DAYS: 'backup.retention_days',
  /** 告警通知开关。 */
  ALERT_ENABLED: 'alert.enabled',
  /** 告警 Webhook 类型：'' | dingtalk | feishu | generic。 */
  ALERT_WEBHOOK_TYPE: 'alert.webhook_type',
  /** 告警 Webhook URL（敏感，脱敏返回）。 */
  ALERT_WEBHOOK_URL: 'alert.webhook_url',
  /** 审计日志留存天数。 */
  AUDIT_RETENTION_DAYS: 'audit.retention_days',
  /** GitHub Release 自动同步间隔（小时）。 */
  SYNC_INTERVAL_HOURS: 'sync.interval_hours',
  /** SQLite 慢查询阈值（毫秒），前端可调；默认 100。 */
  SQLITE_SLOW_QUERY_MS: 'observability.sqlite_slow_query_ms',
  /** 下载事件（download_events）留存天数；默认 90。 */
  DOWNLOAD_EVENT_RETENTION_DAYS: 'observability.download_event_retention_days',
  /** 下载会话（download_sessions）留存天数；默认 90。 */
  DOWNLOAD_SESSION_RETENTION_DAYS: 'observability.download_session_retention_days',
  /** 管理员登录账号（用户名），缺省 admin。 */
  USERNAME: 'auth.username',
  /** 管理员密码 bcrypt 哈希（空则回退 ADMIN_PASSWORD 环境变量）。 */
  PASSWORD_HASH: 'auth.password_hash',
} as const;

export type SettingsKey = (typeof SETTINGS_KEYS)[keyof typeof SETTINGS_KEYS];

/** 默认设置（seed 预置 + 读取回退）。 */
export const DEFAULT_SETTINGS: Record<SettingsKey, string> = {
  [SETTINGS_KEYS.LOGIN_MAX_ATTEMPTS]: '5',
  [SETTINGS_KEYS.LOGIN_LOCKOUT_MINUTES]: '15',
  [SETTINGS_KEYS.SESSION_TTL_HOURS]: '12',
  [SETTINGS_KEYS.BACKUP_ENABLED]: 'false',
  [SETTINGS_KEYS.BACKUP_INTERVAL_HOURS]: '24',
  [SETTINGS_KEYS.BACKUP_RETENTION_DAYS]: '14',
  [SETTINGS_KEYS.ALERT_ENABLED]: 'false',
  [SETTINGS_KEYS.ALERT_WEBHOOK_TYPE]: '',
  [SETTINGS_KEYS.ALERT_WEBHOOK_URL]: '',
  [SETTINGS_KEYS.AUDIT_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.SYNC_INTERVAL_HOURS]: '24',
  [SETTINGS_KEYS.SQLITE_SLOW_QUERY_MS]: '100',
  [SETTINGS_KEYS.DOWNLOAD_EVENT_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.DOWNLOAD_SESSION_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.USERNAME]: 'admin',
  [SETTINGS_KEYS.PASSWORD_HASH]: '',
};

/** 需要脱敏（不可回显明文）的设置键。 */
export const SENSITIVE_SETTING_KEYS: readonly SettingsKey[] = [
  SETTINGS_KEYS.ALERT_WEBHOOK_URL,
  SETTINGS_KEYS.PASSWORD_HASH,
];
