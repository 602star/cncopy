import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import type { z } from 'zod';
import { createLogger } from '@cncopy/shared';
import { observeHttp, inflightInc, inflightDec } from '@cncopy/observability';
import { getPool } from './db';
import { isAuthenticated, clientIp } from './auth';
import { zodIssues } from './validation';

const logger = createLogger('admin-api');

const SERVICE = 'admin';

/**
 * Admin API 路由的统一骨架。
 *
 * 收敛 20+ 个 route.ts 里重复的样板:
 *   - 鉴权(isAuthenticated → 401)
 *   - 连接池注入(createDb(getPool()))
 *   - JSON body + zod 校验(validation_failed 400)
 *   - [id] 路径参数解析(invalid_id 400)
 *   - 统一错误信封 { error, details? }
 *
 * handler 只写业务逻辑,返回 ApiResponse;路由退化为 1~2 行薄壳。
 */

export type ApiDb = ReturnType<typeof createDb>;

export interface ApiContext {
  db: ApiDb;
  request: Request;
  /** 经 X-Forwarded-For / X-Real-IP 解析的客户端 IP,供审计埋点使用。 */
  ip: string | null;
  /** 贯穿请求/响应头与系统日志的 Request ID。 */
  requestId: string;
}

export type ApiResponse =
  | { kind: 'ok'; data: unknown; status?: number }
  | { kind: 'error'; error: string; status: number; details?: unknown; message?: string };

// ---- 结果构造 ----

export const ok = (data: unknown, status = 200): ApiResponse => ({ kind: 'ok', data, status });
export const created = (data: unknown): ApiResponse => ({ kind: 'ok', data, status: 201 });
export const badRequest = (error: string, details?: unknown): ApiResponse => ({
  kind: 'error',
  error,
  status: 400,
  details,
});
export const notFound = (error = 'not_found'): ApiResponse => ({ kind: 'error', error, status: 404 });
export const conflict = (error: string, message?: string): ApiResponse => ({
  kind: 'error',
  error,
  status: 409,
  message,
});
/** 通用错误逃逸出口:支持 message / details 任意组合。 */
export const err = (
  error: string,
  status: number,
  opts?: { message?: string; details?: unknown },
): ApiResponse => ({ kind: 'error', error, status, message: opts?.message, details: opts?.details });

// ---- 响应序列化 ----

export function toResponse(res: ApiResponse): NextResponse {
  if (res.kind === 'ok') return NextResponse.json(res.data, { status: res.status ?? 200 });
  const body: Record<string, unknown> = { error: res.error };
  if (res.message !== undefined) body.message = res.message;
  if (res.details !== undefined) body.details = res.details;
  return NextResponse.json(body, { status: res.status });
}

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

function validationFailed(err: z.ZodError): NextResponse {
  return NextResponse.json({ error: 'validation_failed', details: zodIssues(err) }, { status: 400 });
}

// ---- 内部核心 ----

function resolveRequestId(request: Request): string {
  const incoming = request.headers.get('x-request-id')?.trim();
  if (incoming && /^[A-Za-z0-9._-]{4,64}$/.test(incoming)) return incoming;
  return `req_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

async function runAuthenticated<TBody>(
  request: Request,
  route: string,
  bodySchema: z.ZodType<TBody> | undefined,
  handler: (ctx: ApiContext, body: TBody) => Promise<ApiResponse> | ApiResponse,
): Promise<NextResponse> {
  const t0 = process.hrtime.bigint();
  const requestId = resolveRequestId(request);
  inflightInc(SERVICE);
  try {
    if (!(await isAuthenticated(request))) {
      const res = unauthorized();
      res.headers.set('x-request-id', requestId);
      observeHttp(SERVICE, request.method, route, res.status, elapsedMs(t0));
      return res;
    }

    let body = undefined as TBody;
    if (bodySchema) {
      const raw = await request.json().catch(() => null);
      const parsed = bodySchema.safeParse(raw);
      if (!parsed.success) {
        const res = validationFailed(parsed.error);
        res.headers.set('x-request-id', requestId);
        observeHttp(SERVICE, request.method, route, res.status, elapsedMs(t0));
        return res;
      }
      body = parsed.data;
    }

    const ctx: ApiContext = { db: createDb(getPool()), request, ip: clientIp(request), requestId };
    try {
      const res = toResponse(await handler(ctx, body));
      res.headers.set('x-request-id', requestId);
      observeHttp(SERVICE, request.method, route, res.status, elapsedMs(t0));
      return res;
    } catch (err) {
      logger.error('unhandled api error', {
        request_id: requestId,
        route,
        method: request.method,
        error: err instanceof Error ? err : String(err),
      });
      const res = NextResponse.json({ error: 'internal_error', request_id: requestId }, { status: 500 });
      res.headers.set('x-request-id', requestId);
      observeHttp(SERVICE, request.method, route, 500, elapsedMs(t0));
      return res;
    }
  } finally {
    inflightDec(SERVICE);
  }
}

function elapsedMs(t0: bigint): number {
  return Number(process.hrtime.bigint() - t0) / 1e6;
}

// ---- 对外封装 ----

/** 无 [id] 路径参数的 handler 包装(列表/创建等)。 */
export function defineApi<TBody = undefined>(opts: {
  body?: z.ZodType<TBody>;
  handler: (ctx: ApiContext, body: TBody) => Promise<ApiResponse> | ApiResponse;
}): (request: Request) => Promise<NextResponse> {
  return (request: Request) => {
    const route = new URL(request.url).pathname;
    return runAuthenticated(request, route, opts.body, opts.handler);
  };
}

/** 带 [id] 路径参数的 handler 包装(详情/更新/删除等)。 */
export function defineIdApi<TBody = undefined>(opts: {
  body?: z.ZodType<TBody>;
  /** 为 true 时额外拒绝 id <= 0(与部分路由的严格校验一致)。 */
  positive?: boolean;
  handler: (ctx: ApiContext, id: number, body: TBody) => Promise<ApiResponse> | ApiResponse;
}): (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<NextResponse> {
  return async (
    request: Request,
    context: { params: Promise<{ id: string }> },
  ): Promise<NextResponse> => {
    const route = new URL(request.url).pathname;
    return runAuthenticated(request, route, opts.body, async (ctx, body) => {
      const { id } = await context.params;
      const numericId = Number(id);
      if (!Number.isInteger(numericId) || (opts.positive && numericId <= 0)) {
        return { kind: 'error', status: 400, error: 'invalid_id' };
      }
      return opts.handler(ctx, numericId, body);
    });
  };
}
