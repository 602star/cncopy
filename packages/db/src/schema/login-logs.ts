import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * 登录日志表（安全审计核心，对标 1Panel 的 login log）。
 *
 * 与 audit_logs 区分：audit_logs 记录「谁改了什么」（操作审计，IP 仅哈希），
 * login_logs 专门记录「登录尝试」的完整安全证据——明文 IP + 来源地址 +
 * 登录方式 + 结果（成功/失败/锁定）+ User-Agent，供安全排查与暴力破解检测。
 *
 * 隐私说明：明文 IP 属于安全审计证据，仅在后台鉴权页面可见；
 * 其余所有访问数据（download_sessions / download_events）仍只存 ip_hash。
 */
export const loginLogs = sqliteTable(
  'login_logs',
  {
    id: integer('id', { mode: 'number' }).primaryKey({ autoIncrement: true }),
    /** 尝试登录的用户名（失败时可能为猜测值，仍记录以辅助排查）。 */
    username: text('username').notNull(),
    /** 明文客户端 IP（安全审计证据）。 */
    ip: text('ip').notNull(),
    /** IP 反查得到的来源（国家/城市/运营商），离线 GeoIP，可能为空。 */
    address: text('address'),
    /** 登录方式，目前固定 password，预留 2FA。 */
    method: text('method').notNull().default('password'),
    /** 结果：success / fail / lockout。 */
    status: text('status').notNull(),
    user_agent: text('user_agent'),
    /** 失败原因等补充信息。 */
    message: text('message'),
    created_at: integer('created_at', { mode: 'timestamp' }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    index('login_logs_created_idx').on(table.created_at),
    index('login_logs_ip_idx').on(table.ip),
    index('login_logs_status_idx').on(table.status),
  ],
);
