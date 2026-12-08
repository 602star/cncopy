import { extractClientIp } from '@cncopy/shared';

/**
 * 提取真实客户端 IP（用于进程内限流键与事件统计）。
 *
 * 委托给 `@cncopy/shared` 的 `extractClientIp`，统一支持 Cloudflare 代理/Tunnel
 *（`CF-Connecting-IP` / `True-Client-IP`）、多层反向代理（`X-Forwarded-For` 从右向左
 * 跳过可信代理防伪造）、`X-Real-IP` 及 IP 格式归一化；无法解析时回退 `'unknown'`。
 */
export function clientIp(request: Request): string {
  return extractClientIp(request) ?? 'unknown';
}
