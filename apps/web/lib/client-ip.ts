/**
 * 提取客户端 IP（用于进程内限流键）。
 *
 * 优先 X-Forwarded-For 首个非空段（跳过空段），回退 X-Real-IP，最后回退
 * 'unknown'。与 lib/events.ts 内部的 requestIp 约定一致（首个非空段），
 * 抽成共享工具供 redeem / search 等路由复用，避免多处内联重复实现。
 */
export function clientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    for (const part of xff.split(',')) {
      const first = part.trim();
      if (first) return first;
    }
  }
  const real = request.headers.get('x-real-ip')?.trim();
  return real || 'unknown';
}
