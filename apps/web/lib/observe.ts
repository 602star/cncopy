import { observeHttp, inflightInc, inflightDec } from '@cncopy/observability';

const SERVICE = 'web';

/**
 * web 侧统一 HTTP 观测包装。
 *
 * 包裹 route handler：进入时并发 +1，结束时上报 method/route/status/延迟，并发 -1。
 * route 传纯路径（如 '/api/search'，与 admin 一致），method 单独传，
 * 避免动态段造成标签基数爆炸。
 * 泛型保留 handler 的精确返回类型（NextResponse 等），透传并读取其 status。
 */
export async function withHttpObserve<T extends Response>(
  route: string,
  method: string,
  handler: () => Promise<T>,
): Promise<T> {
  const t0 = performance.now();
  inflightInc(SERVICE);
  try {
    const res = await handler();
    observeHttp(SERVICE, method, route, res.status, performance.now() - t0);
    return res;
  } catch (err) {
    observeHttp(SERVICE, method, route, 500, performance.now() - t0);
    throw err;
  } finally {
    inflightDec(SERVICE);
  }
}
