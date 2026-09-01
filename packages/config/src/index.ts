/**
 * 平台级环境变量配置的单一读取点。
 *
 * 逐步把散落在 apps/* 的 process.env 直读收敛到这里,提供类型 + 启动即校验。
 * 当前覆盖 web 进程已使用的关键项;后续可继续扩展 SESSION_SECRET / ADMIN_* /
 * UPLOAD_* / DATABASE_URL 等。
 */
import { z } from 'zod';

const schema = z.object({
  /** 平台级 Host(admin),不做租户解析。 */
  ADMIN_HOST: z.string().optional(),
  /** 平台级 Host(analytics),不做租户解析。 */
  ANALYTICS_HOST: z.string().optional(),
  /** 兑换码 HMAC pepper(仅存于环境/Secret Manager)。 */
  REDEEM_CODE_PEPPER: z.string().optional(),
  /** Download Ticket 签名密钥(仅存于环境/Secret Manager)。 */
  TICKET_SIGNING_SECRET: z.string().optional(),
});

export type PlatformEnv = z.infer<typeof schema>;

/** 解析并校验平台级环境变量;缺省读取 process.env。 */
export function loadPlatformEnv(env: NodeJS.ProcessEnv = process.env): PlatformEnv {
  return schema.parse(env);
}

/** 平台级 Host 列表(admin/analytics),供 site-resolver 排除系统 host。 */
export function systemHostnames(env: PlatformEnv = loadPlatformEnv()): string[] {
  return [env.ADMIN_HOST, env.ANALYTICS_HOST].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
}
