import { createHmac, randomBytes } from 'node:crypto';
import type { RedeemScopeType } from './enums';

/**
 * 兑换码纯逻辑(依据 V1_IMPLEMENTATION_PLAN.md §8 / §21)。
 *
 * 不变量:
 * - 完整明文只在生成/导出时存在一次,DB 只存 HMAC 摘要与 prefix;
 * - 兑换码由 CSPRNG 生成(默认 128-bit 熵),human-friendly 分组;
 * - 归一化只做大小写与分隔符处理,不改语义。
 */

/**
 * 归一化:大写、去除空白与连字符,便于同一码的不同书写形式命中同一记录。
 *
 * 粘贴容错(§体验打磨):用户从邮件/IM/表格复制兑换码时常带入:
 * - 首尾空白、换行、制表符;
 * - 全角空格/横线(中文输入法混入);
 * - 「兑换码：」「激活码:」「兑换码-」等前缀标签。
 * 归一化会剥离这些噪声后仅保留 [A-Z0-9],避免「复制对了却提示无效」。
 */
export function normalizeCode(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[\s\u3000\-\u2010-\u2015\uFF0D]+/g, '')
    .replace(/^(兑换码|激活码|卡密|激活密|兑换密)[:：\-—\s]*/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

/** CSPRNG 生成兑换码(默认 16 字节 = 128-bit 熵),返回分组后的 hex。
 *  可选 prefix:生成 `PREFIX-XXXX-...` 格式,便于区分渠道/活动。 */
export function generateCode(bytes = 16, prefix?: string | null): string {
  const hex = randomBytes(bytes).toString('hex').toUpperCase();
  const grouped = (hex.match(/.{1,4}/g) ?? []).join('-');
  const p = normalizePrefix(prefix);
  return p ? `${p}-${grouped}` : grouped;
}

/** 前缀归一化:大写,仅保留字母数字(去掉连字符/空格/非法字符)。 */
export function normalizePrefix(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** 后台搜索用的前缀(取自归一化明文,不存储完整明文)。 */
export function codePrefix(normalized: string, len = 8): string {
  return normalized.slice(0, len);
}

/** HMAC-SHA256(pepper, normalized_code),hex 输出;pepper 仅存于环境/Secret Manager。 */
export function hashCode(pepper: string, normalizedCode: string): string {
  return createHmac('sha256', pepper).update(normalizedCode).digest('hex');
}

export interface CodeValidityInput {
  enabled: boolean;
  valid_from: Date | null;
  expires_at: Date | null;
}

/** 是否仍在有效期内(valid_from 为空视为已生效;expires_at 为空视为永不过期)。 */
export function isCodeInValidityWindow(code: CodeValidityInput, now: Date): boolean {
  if (!code.enabled) return false;
  if (code.valid_from && now.getTime() < code.valid_from.getTime()) return false;
  if (code.expires_at && now.getTime() > code.expires_at.getTime()) return false;
  return true;
}

/** 是否仍有可用次数(max_uses 为 null 视为不限次)。 */
export function isCodeUnderLimit(usedCount: number, maxUses: number | null): boolean {
  if (maxUses === null) return true;
  return usedCount < maxUses;
}

export interface ScopeCode {
  scope_type: RedeemScopeType;
  scope_id: number | null;
}

export interface ScopeTarget {
  siteId: number;
  assetId: number;
  releaseId: number;
  projectId: number;
}

/**
 * 兑换码授权范围校验(§21.1):site/release/asset/product。
 * `site` 范围允许 scope_id 为空(表示整个站点),其余范围必须精确命中。
 */
export function scopeMatches(code: ScopeCode, target: ScopeTarget): boolean {
  switch (code.scope_type) {
    case 'site':
      return code.scope_id === null || code.scope_id === target.siteId;
    case 'asset':
      return code.scope_id === target.assetId;
    case 'release':
      return code.scope_id === target.releaseId;
    case 'product':
      return code.scope_id === target.projectId;
    default:
      return false;
  }
}
