/**
 * 下载重定向目标的安全解析(依据 V1_IMPLEMENTATION_PLAN.md §20.2 / §20.3)。
 *
 * 关键不变量:
 *  - 重定向目标一律来自 DB 中已审批的 Distribution(绝不来自用户 `?url=` 参数);
 *  - URL 在保存与重定向时都要经过 scheme/host 基础校验(纵深防御);
 *  - 统计失败不得阻止 redirect(事件记录由调用方 best-effort 处理)。
 */

import type { DistributionStatus, DistributionType } from './enums';

/**
 * 判定一个字符串是否为可安全重定向的绝对 http/https URL。
 *
 * 拒绝:
 *  - 非字符串 / 空串 / 纯空白;
 *  - 无法解析为 URL;
 *  - 非 http/https scheme(javascript:、data:、mailto:、file: …);
 *  - 缺少 hostname;
 *  - 携带 userinfo(如 `https://user:pass@host`,防止凭据泄漏);
 *  - 协议相对地址(如 `//evil.com`,没有 scheme 无法通过 URL 解析为 http/https)。
 */
export function isSafeHttpUrl(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (!url.hostname) return false;
  if (url.username || url.password) return false;
  return true;
}

/** 无效配置必须回落到站内求助，避免空白链接或邮件参数注入。 */
export function redeemContact(purchase?: string, address?: string) {
  const email = address?.trim();
  return {
    purchaseUrl: isSafeHttpUrl(purchase) ? purchase?.trim() : undefined,
    email: email && /^[^\s@?#&%<>]+@[^\s@?#&%<>]+\.[^\s@?#&%<>]+$/.test(email) ? email : undefined,
  };
}

/** GitHub 官方渠道重定向输入(资产直链 + GITHUB Distribution url)。 */
export interface GithubRedirectInput {
  /** release_assets.browser_download_url。 */
  browserDownloadUrl: string | null;
  /** 该资产 GITHUB distribution 的 url(由 github-sync 自动维护,可被后台覆盖)。 */
  githubDistributionUrl: string | null;
}

/**
 * 解析 GitHub 官方渠道的重定向目标。
 * 优先使用 GITHUB Distribution 的 url,回退到资产直链;两者都不安全时返回 null。
 */
export function resolveGithubRedirectUrl(input: GithubRedirectInput): string | null {
  if (input.githubDistributionUrl && isSafeHttpUrl(input.githubDistributionUrl)) {
    return input.githubDistributionUrl;
  }
  if (input.browserDownloadUrl && isSafeHttpUrl(input.browserDownloadUrl)) {
    return input.browserDownloadUrl;
  }
  return null;
}

/** PAN 网盘渠道重定向输入。 */
export interface PanRedirectInput {
  type: DistributionType;
  status: DistributionStatus;
  url: string | null;
}

/**
 * 解析 PAN 网盘渠道的重定向目标。
 * 只有 type=PAN 且 status 为 READY / AUTH_REQUIRED 且 url 安全时才允许重定向。
 * 其它 type(GITHUB/DIRECT)、非就绪状态、或不安全 url 一律拒绝。
 */
export function resolvePanRedirectUrl(input: PanRedirectInput): string | null {
  if (input.type !== 'PAN') return null;
  if (input.status !== 'READY' && input.status !== 'AUTH_REQUIRED') return null;
  if (!input.url || !isSafeHttpUrl(input.url)) return null;
  return input.url;
}

/**
 * 页面是否应展示某条 PAN 网盘链接。
 * 与 {@link resolvePanRedirectUrl} 的 type/status 判定保持一致(不含 url 校验,
 * 因为展示用与重定向用的关注点不同;url 校验在重定向时再次执行)。
 */
export function isShowablePan(input: { type: DistributionType; status: DistributionStatus }): boolean {
  return input.type === 'PAN' && (input.status === 'READY' || input.status === 'AUTH_REQUIRED');
}
