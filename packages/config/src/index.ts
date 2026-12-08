/**
 * 平台级环境变量配置的单一读取点。
 *
 * 覆盖 db / web / admin / workers 已使用的关键项,提供类型化读取;
 * 严格性(生产必填校验)由各使用点按需在自身逻辑里实施,此处保持宽松读取,
 * 避免在 dev 无 SESSION_SECRET 等情况下启动即崩。
 *
 * 兼容旧导出:loadPlatformEnv / systemHostnames 仍保留(web 仍在用)。
 */
import { z } from 'zod';

export const platformEnvSchema = z.object({
  /** Node 环境(development / production / test)。 */
  NODE_ENV: z.string().optional(),
  /** SQLite 文件路径(见 @cncopy/db resolveDbFile 的语义)。 */
  DATABASE_URL: z.string().optional(),
  /** 平台级 Host(admin),不做租户解析。 */
  ADMIN_HOST: z.string().optional(),
  /** 平台级 Host(analytics),不做租户解析。 */
  ANALYTICS_HOST: z.string().optional(),
  /** 后台会话 HMAC 签名密钥(仅存于环境/Secret Manager)。 */
  SESSION_SECRET: z.string().optional(),
  /** 后台管理员密码(仅存于环境/Secret Manager)。 */
  ADMIN_PASSWORD: z.string().optional(),
  /** 后台管理员账号名。 */
  ADMIN_USERNAME: z.string().optional(),
  /** 兑换码 HMAC pepper(仅存于环境/Secret Manager)。 */
  REDEEM_CODE_PEPPER: z.string().optional(),
  /** Download Ticket 签名密钥(仅存于环境/Secret Manager)。 */
  TICKET_SIGNING_SECRET: z.string().optional(),
  /** 手动上传资产目录(admin 写、网关读)。 */
  UPLOAD_ROOT: z.string().optional(),
  /** 本地 download-gateway 端口覆盖(dev 用)。 */
  GATEWAY_PORT: z.string().optional(),
  /** GitHub 公开仓 token(同步用)。 */
  GITHUB_TOKEN_PUBLIC: z.string().optional(),
  /** GitHub 私有仓 token(同步用)。 */
  GITHUB_TOKEN_PRIVATE: z.string().optional(),
  /** github-sync 锁文件路径覆盖。 */
  GITHUB_SYNC_LOCK_FILE: z.string().optional(),
  /** github-sync 僵尸锁接管阈值(毫秒)。 */
  GITHUB_SYNC_LOCK_STALE_MS: z.string().optional(),
  /** 代理信任模式(auto / cloudflare / proxy / off,默认 auto)。 */
  TRUST_PROXY_MODE: z.string().optional(),
  /** 额外可信反代 IP/CIDR 列表(逗号分隔)。 */
  TRUSTED_PROXY_CIDRS: z.string().optional(),
  /** 可选自定义最高优先级真实 IP 请求头名。 */
  REAL_IP_HEADER: z.string().optional(),
});

export type AppConfig = z.infer<typeof platformEnvSchema>;

/** @deprecated 使用 AppConfig / loadConfig。 */
export type PlatformEnv = AppConfig;

/** 解析并校验平台级环境变量;缺省读取 process.env。 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return platformEnvSchema.parse(env);
}

/** @deprecated 使用 loadConfig。 */
export function loadPlatformEnv(env: NodeJS.ProcessEnv = process.env): PlatformEnv {
  return loadConfig(env);
}

/** 平台级 Host 列表(admin/analytics),供 site-resolver 排除系统 host。 */
export function systemHostnames(env: AppConfig = loadConfig()): string[] {
  return [env.ADMIN_HOST, env.ANALYTICS_HOST].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
}
