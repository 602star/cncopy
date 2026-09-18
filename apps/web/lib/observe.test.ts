import { describe, expect, it } from 'vitest';
import { metricsText } from '@cncopy/observability';
import { withHttpObserve } from './observe';

/**
 * 从 Prometheus 文本中读取指定指标在给定标签下的值（不存在返回 undefined）。
 * 通过 @cncopy/observability 导出的序列化入口读取，避免直接依赖 prom-client
 * （pnpm 严格隔离下它不是 apps/web 的直接依赖）。
 */
async function metricValue(
  name: string,
  labels: Record<string, string>,
): Promise<number | undefined> {
  const text = await metricsText();
  const wanted = Object.entries(labels)
    .map(([k, v]) => `${k}="${v}"`)
    .join(',');
  for (const line of text.split('\n')) {
    if (!line.startsWith(`${name}{`)) continue;
    const close = line.lastIndexOf('}');
    if (line.slice(name.length + 1, close) !== wanted) continue;
    return Number(line.slice(close + 1).trim());
  }
  return undefined;
}

describe('withHttpObserve', () => {
  it('透传 handler 返回值', async () => {
    const res = await withHttpObserve('/api/health', 'GET', async () => new Response('ok'));
    expect(res.status).toBe(200);
  });

  it('按 handler 返回的 status 上报请求计数', async () => {
    await withHttpObserve('/api/probe-status', 'GET', async () => new Response('x', { status: 418 }));
    expect(await metricValue('cncopy_http_requests_total', {
      service: 'web',
      method: 'GET',
      route: '/api/probe-status',
      status: '418',
    })).toBe(1);
  });

  it('handler 抛错时按 500 上报并把异常继续抛出', async () => {
    await expect(
      withHttpObserve('/api/probe-throw', 'POST', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await metricValue('cncopy_http_requests_total', {
      service: 'web',
      method: 'POST',
      route: '/api/probe-throw',
      status: '500',
    })).toBe(1);
  });

  it('成功与失败路径都会把并发计数还原（不泄漏 inflight）', async () => {
    await withHttpObserve('/api/probe-ok', 'GET', async () => new Response('ok'));
    await expect(
      withHttpObserve('/api/probe-fail', 'GET', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow();

    expect(await metricValue('cncopy_http_inflight_requests', { service: 'web' })).toBe(0);
  });

  it('请求进行中并发计数为 1', async () => {
    let during: number | undefined;
    await withHttpObserve('/api/probe-inflight', 'GET', async () => {
      during = await metricValue('cncopy_http_inflight_requests', { service: 'web' });
      return new Response('ok');
    });
    expect(during).toBe(1);
  });
});
