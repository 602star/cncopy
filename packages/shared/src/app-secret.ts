import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * 统一主密钥（APP_SECRET）子密钥派生与持久化读取（服务端专用，含 node:crypto / node:fs）。
 *
 * 算法与 Go 网关（apps/download-gateway/internal/gateway/config.go）保持字节级一致：
 *   HMAC-SHA256(key = UTF8(masterSecret), msg = "cncopy:secret:v1:" + purpose) -> 64 位小写 hex
 *
 * 解析优先级：
 *   1. 独立环境变量（非空）
 *   2. APP_SECRET 环境变量（trim 后非空）
 *   3. APP_SECRET_FILE 文件，或 APP_RUNTIME_DIR/.app-secret 文件（trim 后非空）
 *
 * 注意：此模块依赖 node:crypto / node:fs，只能被服务端（nodejs runtime）代码导入，
 * 请使用精确子路径 `@cncopy/shared/app-secret`。
 */

export const APP_SECRET_DOMAIN_PREFIX = 'cncopy:secret:v1:';
export const DEFAULT_APP_SECRET_FILENAME = '.app-secret';

export const APP_SECRET_ENV_MAP = {
  session: 'SESSION_SECRET',
  ticket: 'TICKET_SIGNING_SECRET',
  redeem: 'REDEEM_CODE_PEPPER',
  'card-derivation': 'CARD_DERIVATION_SECRET',
  'card-signing': 'CARD_SIGNING_SECRET',
  preview: 'PREVIEW_SECRET',
} as const;

export type AppSecretPurpose = keyof typeof APP_SECRET_ENV_MAP;

/** 从主密钥按用途派生 64 位小写 hex 子密钥。 */
export function deriveAppSecret(masterSecret: string, purpose: AppSecretPurpose): string {
  return createHmac('sha256', masterSecret)
    .update(`${APP_SECRET_DOMAIN_PREFIX}${purpose}`)
    .digest('hex');
}

/**
 * 解析主密钥文件路径：优先 APP_SECRET_FILE，其次 <APP_RUNTIME_DIR>/.app-secret。
 */
export function resolveAppSecretFilePath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = env.APP_SECRET_FILE?.trim();
  if (explicit) return explicit;
  const runtimeDir = env.APP_RUNTIME_DIR?.trim();
  if (runtimeDir) return path.join(runtimeDir, DEFAULT_APP_SECRET_FILENAME);
  return undefined;
}

function readSecretFile(filePath: string): string | undefined {
  try {
    const content = readFileSync(filePath, 'utf8').trim();
    return content.length > 0 ? content : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 读取主密钥（纯只读）：优先 APP_SECRET 环境变量，其次读取持久化密钥文件。
 */
export function readAppMasterSecret(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const master = env.APP_SECRET?.trim();
  if (master && master.length > 0) return master;
  const filePath = resolveAppSecretFilePath(env);
  if (filePath) return readSecretFile(filePath);
  return undefined;
}

/**
 * 仅在 admin 启动阶段调用：若未配置 APP_SECRET 且存在持久化目标路径，
 * 自动原子生成 64 位随机主密钥落盘（已存在则直接读取，绝不覆盖）。
 */
export function ensureAppSecretFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const master = env.APP_SECRET?.trim();
  if (master && master.length > 0) return master;
  const filePath = resolveAppSecretFilePath(env);
  if (!filePath) return undefined;
  const existing = readSecretFile(filePath);
  if (existing) return existing;

  mkdirSync(path.dirname(filePath), { recursive: true });
  const generated = randomBytes(32).toString('hex');
  try {
    writeFileSync(filePath, `${generated}\n`, { flag: 'wx', mode: 0o600 });
    return generated;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return readSecretFile(filePath) ?? generated;
    }
    throw err;
  }
}

/**
 * 解析指定用途的密钥：优先独立环境变量，其次从 APP_SECRET（或持久化密钥文件）派生。
 */
export function resolveAppSecret(
  purpose: AppSecretPurpose,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const envKey = APP_SECRET_ENV_MAP[purpose];
  const explicit = env[envKey];
  if (explicit && explicit.length > 0) return explicit;
  const master = readAppMasterSecret(env);
  if (master) return deriveAppSecret(master, purpose);
  return undefined;
}
