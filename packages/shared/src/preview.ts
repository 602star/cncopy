import { createHmac, timingSafeEqual } from 'node:crypto';
import { resolveAppSecret } from './app-secret';

/**
 * 站点预览临时令牌(纯逻辑,服务端专用,含 node:crypto)。
 *
 * 管理员在后台点击「预览」时,由 admin 端用 PREVIEW_SECRET 签发一个带过期时间的
 * HMAC 令牌;web 端验证签名 + 过期后,绕过 Host / status 解析直接按 siteId 渲染
 * 指定站点(支持预览 DRAFT / DISABLED 站点)。
 *
 * 注意:此模块依赖 node:crypto,只能被服务端(nodejs runtime)代码导入,不得
 * 被客户端组件引入(否则会被 Turbopack 编译进浏览器 chunk)。导入请使用精确
 * 子路径 `@cncopy/shared/preview`,而非 barrel。
 */

export const PREVIEW_TTL_MS = 60 * 60 * 1000; // 默认 1 小时

/** 签发预览令牌:`<siteId>.<expiresAtMs>.<hmac-sha256 base64url>`。 */
export function signPreviewToken(secret: string, siteId: number, expiresAt: number, revisionId?: number): string {
  const data = revisionId === undefined ? `${siteId}.${expiresAt}` : `${siteId}.${expiresAt}.${revisionId}`;
  const sig = createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function previewClaimsFromToken(secret: string, token: string, now = Date.now()):
  { siteId: number; revisionId?: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const siteId = Number(parts[0]);
  const expiresAt = Number(parts[1]);
  const revisionId = parts.length === 4 ? Number(parts[2]) : undefined;
  if (!Number.isSafeInteger(siteId) || siteId <= 0 || !Number.isFinite(expiresAt) || expiresAt <= now ||
    (revisionId !== undefined && (!Number.isSafeInteger(revisionId) || revisionId <= 0))) return null;
  const data = parts.slice(0, -1).join('.');
  const expected = createHmac('sha256', secret).update(data).digest('base64url');
  const a = Buffer.from(parts.at(-1) ?? '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { siteId, ...(revisionId === undefined ? {} : { revisionId }) };
}

export function previewSiteIdFromToken(secret: string, token: string, now = Date.now()): number | null {
  return previewClaimsFromToken(secret, token, now)?.siteId ?? null;
}

/** 开发环境默认预览密钥;生产必须注入 PREVIEW_SECRET(否则无法签发/验证)。 */
const DEV_DEFAULT_PREVIEW_SECRET = 'cncopy-dev-preview-secret';

/**
 * 解析预览密钥:优先 PREVIEW_SECRET,回退 TICKET_SIGNING_SECRET(本地已配),
 * 再回退 APP_SECRET 派生,开发环境回退默认值;生产 fail-closed。
 */
export function previewSecretFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const s = env.PREVIEW_SECRET;
  if (s) return s;
  const t = env.TICKET_SIGNING_SECRET;
  if (t) return t;
  const derived = resolveAppSecret('preview', env);
  if (derived) return derived;
  if (env.NODE_ENV !== 'production') return DEV_DEFAULT_PREVIEW_SECRET;
  throw new Error('PREVIEW_SECRET 未设置,无法签发/验证预览令牌');
}
