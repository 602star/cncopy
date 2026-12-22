import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST } from './route';

describe('POST /api/router/metrics', () => {
  const prevToken = process.env.GATEWAY_INTERNAL_TOKEN;
  const prevInternalToken = process.env.INTERNAL_TOKEN;

  beforeEach(() => {
    process.env.GATEWAY_INTERNAL_TOKEN = 'test-gateway-internal-token';
    delete process.env.INTERNAL_TOKEN;
  });

  afterEach(() => {
    if (prevToken === undefined) delete process.env.GATEWAY_INTERNAL_TOKEN;
    else process.env.GATEWAY_INTERNAL_TOKEN = prevToken;
    if (prevInternalToken === undefined) delete process.env.INTERNAL_TOKEN;
    else process.env.INTERNAL_TOKEN = prevInternalToken;
  });

  it('无鉴权头时返回 401', async () => {
    const req = new Request('http://localhost:3456/api/router/metrics', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ node_id: 'gw-01' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('错误 Bearer Token 返回 401', async () => {
    const req = new Request('http://localhost:3456/api/router/metrics', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer wrong-token',
      },
      body: JSON.stringify({ node_id: 'gw-01' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('非法 node_id 或非法 endpoint 返回 400', async () => {
    const badNode = new Request('http://localhost:3456/api/router/metrics', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-gateway-internal-token',
      },
      body: JSON.stringify({ node_id: 'bad node/id!' }),
    });
    expect((await POST(badNode)).status).toBe(400);

    const badEndpoint = new Request('http://localhost:3456/api/router/metrics', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer test-gateway-internal-token',
      },
      body: JSON.stringify({ node_id: 'gw-01', endpoint: 'javascript:alert(1)' }),
    });
    expect((await POST(badEndpoint)).status).toBe(400);
  });
});
