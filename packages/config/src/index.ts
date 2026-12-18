/**
 * 平台级环境变量配置的单一读取点。
 *
 * 覆盖 db / web / admin / workers 已使用的关键项,提供类型化读取;
 * 严格性(生产必填校验)由各使用点按需在自身逻辑里实施,此处保持宽松读取,
 * 避免在 dev 无 SESSION_SECRET 等情况下启动即崩。
 *
 * 兼容旧导出:loadPlatformEnv / systemHostnames 仍保留(web 仍在用)。
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/** 与 @cncopy/shared/app-secret 及 Go 网关保持字节级一致的派生前缀。 */
const APP_SECRET_DOMAIN_PREFIX = 'cncopy:secret:v1:';

function deriveFromMaster(master: string, purpose: string): string {
  return createHmac('sha256', master)
    .update(`${APP_SECRET_DOMAIN_PREFIX}${purpose}`)
    .digest('hex');
}

function readMasterSecret(env: {
  APP_SECRET?: string;
  APP_SECRET_FILE?: string;
  APP_RUNTIME_DIR?: string;
}): string | undefined {
  const direct = env.APP_SECRET?.trim();
  if (direct) return direct;
  const filePath =
    env.APP_SECRET_FILE?.trim() ||
    (env.APP_RUNTIME_DIR?.trim() ? path.join(env.APP_RUNTIME_DIR.trim(), '.app-secret') : '');
  if (!filePath) return undefined;
  try {
    const content = readFileSync(filePath, 'utf8').trim();
    return content || undefined;
  } catch {
    return undefined;
  }
}

export const platformEnvSchema = z.object({
  /** Node 环境(development / production / test)。 */
  NODE_ENV: z.string().optional(),
  /** SQLite 文件路径(见 @cncopy/db resolveDbFile 的语义)。 */
  DATABASE_URL: z.string().optional(),
  /** 平台级 Host(admin),不做租户解析。 */
  ADMIN_HOST: z.string().optional(),
  /** 平台级 Host(analytics),不做租户解析。 */
  ANALYTICS_HOST: z.string().optional(),
  /** 统一主密钥(可选):未配独立密钥时自动按用途 HMAC-SHA256 派生。 */
  APP_SECRET: z.string().optional(),
  /** 统一主密钥文件路径(可选,默认 <APP_RUNTIME_DIR>/.app-secret)。 */
  APP_SECRET_FILE: z.string().optional(),
  /** 持久化运行目录(可选)。 */
  APP_RUNTIME_DIR: z.string().optional(),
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
  /** 自动发卡派生密钥。 */
  CARD_DERIVATION_SECRET: z.string().optional(),
  /** 自动发卡请求签名密钥。 */
  CARD_SIGNING_SECRET: z.string().optional(),
  /** 站点预览令牌签名密钥。 */
  PREVIEW_SECRET: z.string().optional(),
  /** 手动上传资产目录(admin 写、网关读)。 */
  UPLOAD_ROOT: z.string().optional(),
  /** 本地 download-gateway 端口覆盖(dev 用)。 */
  GATEWAY_PORT: z.string().optional(),
  /** GitHub 公开仓 token(同步用)。 */
  GITHUB_TOKEN_PUBLIC: z.string().optional(),
  /** GitHub 私有仓 token(同步用)。 */
  GITHUB_TOKEN_PRIVATE: z.string().optional(),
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

/** 解析并校验平台级环境变量;缺省读取 process.env。支持 APP_SECRET（或持久化密钥文件）自动派生缺失的子密钥。 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = platformEnvSchema.parse(env);
  const master = readMasterSecret(parsed);
  if (!master) return parsed;
  return {
    ...parsed,
    SESSION_SECRET: parsed.SESSION_SECRET || deriveFromMaster(master, 'session'),
    TICKET_SIGNING_SECRET: parsed.TICKET_SIGNING_SECRET || deriveFromMaster(master, 'ticket'),
    REDEEM_CODE_PEPPER: parsed.REDEEM_CODE_PEPPER || deriveFromMaster(master, 'redeem'),
    CARD_DERIVATION_SECRET:
      parsed.CARD_DERIVATION_SECRET || deriveFromMaster(master, 'card-derivation'),
    CARD_SIGNING_SECRET: parsed.CARD_SIGNING_SECRET || deriveFromMaster(master, 'card-signing'),
    PREVIEW_SECRET: parsed.PREVIEW_SECRET || deriveFromMaster(master, 'preview'),
  };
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
