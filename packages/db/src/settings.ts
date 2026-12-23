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
  /** 后台 Host 白名单校验开关（默认关闭，新部署不启用）。 */
  ADMIN_HOST_ALLOWLIST_ENABLED: 'auth.admin_host_allowlist_enabled',
  /** 后台 Host 白名单列表（逗号或换行分隔，启用开关后生效）。 */
  ADMIN_HOST_ALLOWLIST: 'auth.admin_host_allowlist',
  /** Web 端示范测试站开关（无已上线站点时展示内置示范站）。 */
  WEB_DEMO_SITE_ENABLED: 'web.demo_site_enabled',
  /** 定时备份开关。 */
  FULL_BACKUP_ENABLED: 'backup.full_enabled',
  FULL_BACKUP_INTERVAL_HOURS: 'backup.full_interval_hours',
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
  /** 告警 Webhook 最低触发级别：warning | critical（空 = 全部）。 */
  ALERT_WEBHOOK_MIN_SEVERITY: 'alert.webhook_min_severity',
  /** 前台邮件开关，独立于运维告警。 */
  MEMBER_UPDATES: 'member.updates',
  DAILY_HOUR:'report.daily_hour',
  MEMBER_MAIL: 'member.mail',
  DIRECTORY_DOMAINS: 'directory.domains',
  ALERT_EMAIL_ENABLED: 'alert.email_enabled',
  /** SMTP 服务器地址（自建邮件服务器）。 */
  ALERT_EMAIL_SMTP_HOST: 'alert.email_smtp_host',
  /** SMTP 端口（465 SSL / 587 STARTTLS）。 */
  ALERT_EMAIL_SMTP_PORT: 'alert.email_smtp_port',
  /** SMTP 是否 SSL（true=465 / false=587 STARTTLS）。 */
  ALERT_EMAIL_SMTP_SECURE: 'alert.email_smtp_secure',
  /** 是否校验 TLS 证书（false = 忽略 SSL 错误，适配自签名）。 */
  ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED: 'alert.email_tls_reject_unauthorized',
  /** SMTP 用户名（可为空 = 免认证）。 */
  ALERT_EMAIL_USER: 'alert.email_user',
  /** SMTP 密码（敏感，脱敏返回）。 */
  ALERT_EMAIL_PASS: 'alert.email_pass',
  /** 发件人地址。 */
  ALERT_EMAIL_FROM: 'alert.email_from',
  /** 收件人（逗号分隔多地址）。 */
  ALERT_EMAIL_TO: 'alert.email_to',
  /** 邮件最低触发级别。 */
  ALERT_EMAIL_MIN_SEVERITY: 'alert.email_min_severity',
  /** Bark 推送开关。 */
  ALERT_BARK_ENABLED: 'alert.bark_enabled',
  /** Bark 服务地址（官方 https://api.day.app 或自建 bark-server）。 */
  ALERT_BARK_SERVER: 'alert.bark_server',
  /** Bark 设备推送 Key（敏感，脱敏返回）。 */
  ALERT_BARK_KEY: 'alert.bark_key',
  /** Bark 分组（可选）。 */
  ALERT_BARK_GROUP: 'alert.bark_group',
  /** Bark 最低触发级别。 */
  ALERT_BARK_MIN_SEVERITY: 'alert.bark_min_severity',
  /** 审计日志留存天数。 */
  AUDIT_RETENTION_DAYS: 'audit.retention_days',
  /** GitHub Release 自动同步间隔（小时）。 */
  SYNC_INTERVAL_HOURS: 'sync.interval_hours',
  /** SQLite 慢查询阈值（毫秒），前端可调；默认 100。 */
  SQLITE_SLOW_QUERY_MS: 'observability.sqlite_slow_query_ms',
  /** 运行监控趋势采样间隔（分钟，1-60）；默认 5。 */
  OBSERVABILITY_SAMPLE_INTERVAL_MINUTES: 'observability.sample_interval_minutes',
  /** 运行监控历史指标保留天数（1-365）；默认 30。 */
  OBSERVABILITY_RETENTION_DAYS: 'observability.retention_days',
  /** 运行监控默认进程视角：admin | web | both；默认 admin。 */
  OBSERVABILITY_DEFAULT_PROCESS: 'observability.default_process',
  /** 下载事件（download_events）留存天数；默认 90。 */
  DOWNLOAD_EVENT_RETENTION_DAYS: 'observability.download_event_retention_days',
  /** 下载会话（download_sessions）留存天数；默认 90。 */
  DOWNLOAD_SESSION_RETENTION_DAYS: 'observability.download_session_retention_days',
  /** 前台访问分析（page_views）留存天数；默认 90。 */
  PAGE_VIEW_RETENTION_DAYS: 'observability.page_view_retention_days',
  /** 管理员登录账号（用户名），缺省 admin。 */
  USERNAME: 'auth.username',
  /** 管理员密码 bcrypt 哈希（空则回退 ADMIN_PASSWORD 环境变量）。 */
  PASSWORD_HASH: 'auth.password_hash',
  /** 访客免费高速直链总开关。 */
  FREE_DIRECT_ENABLED: 'free_direct.enabled',
  /** 免费高速直链滑动窗口周期（天，如 7=每周 / 30=每月）。 */
  FREE_DIRECT_WINDOW_DAYS: 'free_direct.window_days',
  /** 单访客（Cookie / 浏览器指纹）每周期免费次数。 */
  FREE_DIRECT_MAX_USES: 'free_direct.max_uses',
  /** 单真实 IP 每周期兜底上限（0 表示与 FREE_DIRECT_MAX_USES 相同）。 */
  FREE_DIRECT_IP_MAX_USES: 'free_direct.ip_max_uses',
  /** 免费额度作用域：global（多站全局共享）| site（单站独立）。 */
  FREE_DIRECT_SCOPE: 'free_direct.scope',
  /** 免费直链允许的最大文件体积（MB，0=不限）。 */
  FREE_DIRECT_MAX_FILE_MB: 'free_direct.max_file_mb',
  /** 免费高速直链是否启用 Cloudflare Turnstile 人机校验。 */
  FREE_DIRECT_TURNSTILE_ENABLED: 'free_direct.turnstile_enabled',
  /** Cloudflare Turnstile Site Key（公钥，前端加载组件用）。 */
  FREE_DIRECT_TURNSTILE_SITE_KEY: 'free_direct.turnstile_site_key',
  /** Cloudflare Turnstile Secret Key（私钥，敏感，脱敏返回）。 */
  FREE_DIRECT_TURNSTILE_SECRET_KEY: 'free_direct.turnstile_secret_key',
  /** SEO IndexNow 推送密钥（8-128 位字母/数字/连字符，前台自动响应 /<KEY>.txt）。 */
  SEO_INDEXNOW_KEY: 'seo.indexnow_key',
  /** GitHub Release 公开仓库同步 Token（敏感，脱敏返回；环境变量 GITHUB_TOKEN_PUBLIC 兜底）。 */
  SYNC_GITHUB_TOKEN_PUBLIC: 'sync.github_token_public',
  /** AI 摘要 OpenAI 兼容接口 Key（敏感，脱敏返回；环境变量 OPENAI_API_KEY 兜底）。 */
  AI_OPENAI_API_KEY: 'ai.openai_api_key',
  /** AI 摘要 OpenAI 兼容接口 Base URL（默认 https://api.openai.com/v1）。 */
  AI_OPENAI_BASE_URL: 'ai.openai_base_url',
  /** AI 摘要模型名（默认 gpt-4o-mini）。 */
  AI_OPENAI_MODEL: 'ai.openai_model',
  /** 单文件上传体积上限（MB，默认 5120 即 5 GiB）。 */
  UPLOAD_MAX_MB: 'upload.max_mb',
  /** 备份导入快照体积上限（MB，默认 512）。 */
  BACKUP_IMPORT_MAX_MB: 'backup.import_max_mb',
  /** 系统在线更新通道：stable | prerelease。 */
  UPDATE_CHANNEL: 'update.channel',
  /** 系统更新本地保留历史版本数（2-20，默认 3）。 */
  UPDATE_KEEP_RELEASES: 'update.keep_releases',
  /** 后台预览/跳转前台的固定源地址（留空则按默认域名解析）。 */
  ADMIN_WEB_ORIGIN: 'admin.web_origin',
} as const;

export type SettingsKey = (typeof SETTINGS_KEYS)[keyof typeof SETTINGS_KEYS];

/** 默认设置（seed 预置 + 读取回退）。 */
export const DEFAULT_SETTINGS: Record<SettingsKey, string> = {
  [SETTINGS_KEYS.LOGIN_MAX_ATTEMPTS]: '5',
  [SETTINGS_KEYS.LOGIN_LOCKOUT_MINUTES]: '15',
  [SETTINGS_KEYS.SESSION_TTL_HOURS]: '12',
  [SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST_ENABLED]: 'false',
  [SETTINGS_KEYS.ADMIN_HOST_ALLOWLIST]: '',
  [SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED]: 'true',
  [SETTINGS_KEYS.FULL_BACKUP_ENABLED]: 'false',
  [SETTINGS_KEYS.FULL_BACKUP_INTERVAL_HOURS]: '24',
  [SETTINGS_KEYS.BACKUP_ENABLED]: 'false',
  [SETTINGS_KEYS.BACKUP_INTERVAL_HOURS]: '24',
  [SETTINGS_KEYS.BACKUP_RETENTION_DAYS]: '14',
  [SETTINGS_KEYS.ALERT_ENABLED]: 'false',
  [SETTINGS_KEYS.ALERT_WEBHOOK_TYPE]: '',
  [SETTINGS_KEYS.ALERT_WEBHOOK_URL]: '',
  [SETTINGS_KEYS.ALERT_WEBHOOK_MIN_SEVERITY]: 'warning',
  [SETTINGS_KEYS.MEMBER_UPDATES]: 'follow',
  [SETTINGS_KEYS.DAILY_HOUR]:'off',
  [SETTINGS_KEYS.MEMBER_MAIL]: 'false',
  [SETTINGS_KEYS.DIRECTORY_DOMAINS]: '',
  [SETTINGS_KEYS.ALERT_EMAIL_ENABLED]: 'false',
  [SETTINGS_KEYS.ALERT_EMAIL_SMTP_HOST]: '',
  [SETTINGS_KEYS.ALERT_EMAIL_SMTP_PORT]: '587',
  [SETTINGS_KEYS.ALERT_EMAIL_SMTP_SECURE]: 'false',
  [SETTINGS_KEYS.ALERT_EMAIL_TLS_REJECT_UNAUTHORIZED]: 'true',
  [SETTINGS_KEYS.ALERT_EMAIL_USER]: '',
  [SETTINGS_KEYS.ALERT_EMAIL_PASS]: '',
  [SETTINGS_KEYS.ALERT_EMAIL_FROM]: '',
  [SETTINGS_KEYS.ALERT_EMAIL_TO]: '',
  [SETTINGS_KEYS.ALERT_EMAIL_MIN_SEVERITY]: 'warning',
  [SETTINGS_KEYS.ALERT_BARK_ENABLED]: 'false',
  [SETTINGS_KEYS.ALERT_BARK_SERVER]: 'https://api.day.app',
  [SETTINGS_KEYS.ALERT_BARK_KEY]: '',
  [SETTINGS_KEYS.ALERT_BARK_GROUP]: '',
  [SETTINGS_KEYS.ALERT_BARK_MIN_SEVERITY]: 'critical',
  [SETTINGS_KEYS.AUDIT_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.SYNC_INTERVAL_HOURS]: '24',
  [SETTINGS_KEYS.SQLITE_SLOW_QUERY_MS]: '100',
  [SETTINGS_KEYS.OBSERVABILITY_SAMPLE_INTERVAL_MINUTES]: '5',
  [SETTINGS_KEYS.OBSERVABILITY_RETENTION_DAYS]: '30',
  [SETTINGS_KEYS.OBSERVABILITY_DEFAULT_PROCESS]: 'admin',
  [SETTINGS_KEYS.DOWNLOAD_EVENT_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.DOWNLOAD_SESSION_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.PAGE_VIEW_RETENTION_DAYS]: '90',
  [SETTINGS_KEYS.USERNAME]: 'admin',
  [SETTINGS_KEYS.PASSWORD_HASH]: '',
  [SETTINGS_KEYS.FREE_DIRECT_ENABLED]: 'false',
  [SETTINGS_KEYS.FREE_DIRECT_WINDOW_DAYS]: '7',
  [SETTINGS_KEYS.FREE_DIRECT_MAX_USES]: '1',
  [SETTINGS_KEYS.FREE_DIRECT_IP_MAX_USES]: '3',
  [SETTINGS_KEYS.FREE_DIRECT_SCOPE]: 'global',
  [SETTINGS_KEYS.FREE_DIRECT_MAX_FILE_MB]: '0',
  [SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_ENABLED]: 'false',
  [SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SITE_KEY]: '',
  [SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SECRET_KEY]: '',
  [SETTINGS_KEYS.SEO_INDEXNOW_KEY]: '',
  [SETTINGS_KEYS.SYNC_GITHUB_TOKEN_PUBLIC]: '',
  [SETTINGS_KEYS.AI_OPENAI_API_KEY]: '',
  [SETTINGS_KEYS.AI_OPENAI_BASE_URL]: 'https://api.openai.com/v1',
  [SETTINGS_KEYS.AI_OPENAI_MODEL]: 'gpt-4o-mini',
  [SETTINGS_KEYS.UPLOAD_MAX_MB]: '5120',
  [SETTINGS_KEYS.BACKUP_IMPORT_MAX_MB]: '512',
  [SETTINGS_KEYS.UPDATE_CHANNEL]: 'stable',
  [SETTINGS_KEYS.UPDATE_KEEP_RELEASES]: '3',
  [SETTINGS_KEYS.ADMIN_WEB_ORIGIN]: '',
};

/** 需要脱敏（不可回显明文）的设置键。 */
export const SENSITIVE_SETTING_KEYS: readonly SettingsKey[] = [
  SETTINGS_KEYS.ALERT_WEBHOOK_URL,
  SETTINGS_KEYS.ALERT_EMAIL_PASS,
  SETTINGS_KEYS.ALERT_BARK_KEY,
  SETTINGS_KEYS.PASSWORD_HASH,
  SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SECRET_KEY,
  SETTINGS_KEYS.SYNC_GITHUB_TOKEN_PUBLIC,
  SETTINGS_KEYS.AI_OPENAI_API_KEY,
];
