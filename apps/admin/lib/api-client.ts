'use client';

/**
 * Admin 统一请求/错误反馈基座。
 *
 * 目标:消除各页面散落的 `fetch().then(r => r.json())` 静默失败问题,统一:
 *  - HTTP 非 2xx 时提取后端 `{ error, message, details }` 中的中文提示;
 *  - 401 会话过期统一跳登录;
 *  - 可选自动 toast 提示;
 *  - `useApi`/`useApiList` 提供 loading / error / reload 状态。
 *
 * 后端错误契约(见各 route.ts):
 *   { error: 'validation_failed', details: [...] }  400
 *   { error: 'unauthorized' }                        401
 *   { error: 'not_found' | 'site_not_found' | ... }  404
 *   { error: 'canonical_primary_exists', message }   409
 *   { error: 'insert_failed' }                       500
 *
 * `message` 为面向用户的中文文案;缺失时回退到 `error` 码的中文映射。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { showToast } from '@cncopy/ui';

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** 常见错误码 → 中文文案回退(后端已给 message 时优先用后端文案)。 */
const ERROR_MESSAGE_MAP: Record<string, string> = {
  unauthorized: '未登录或会话已过期',
  not_found: '记录不存在',
  invalid_id: '参数不合法',
  validation_failed: '提交内容校验失败',
  insert_failed: '写入失败,请稍后重试',
  site_not_found: '站点不存在',
  project_not_found: '项目不存在',
  canonical_primary_exists: '该站点已存在启用中的主域名',
  host_in_use: '该域名已被使用',
  code_not_found: '兑换码不存在',
};

export function messageForError(error: unknown, fallback = '操作失败'): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

/** 将后端任意错误体映射为用户可读中文。 */
export function resolveErrorMessage(
  body: unknown,
  status: number,
  statusText: string,
): string {
  const b = (body ?? {}) as { message?: string; error?: string };
  if (typeof b.message === 'string' && b.message.length > 0) return b.message;
  if (typeof b.error === 'string') {
    const mapped = ERROR_MESSAGE_MAP[b.error];
    if (mapped) return mapped;
    if (b.error.length > 0) return b.error;
  }
  return statusText || `请求失败 (HTTP ${status})`;
}

async function parseError(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // 非 JSON 响应(如 500 HTML),忽略 body。
  }
  const code =
    typeof (body as { error?: unknown } | null)?.error === 'string'
      ? ((body as { error: string }).error)
      : 'http_error';
  const message = resolveErrorMessage(body, res.status, res.statusText);
  const details = (body as { details?: unknown } | null)?.details;
  return new ApiError(res.status, code, message, details);
}

export interface ApiRequestOptions extends RequestInit {
  /** 失败时是否自动 toast(默认 true)。 */
  toast?: boolean;
  /** 401 时是否跳登录(默认 true)。 */
  redirectOnUnauthorized?: boolean;
}

function redirectToLogin(): void {
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.href = '/login';
  }
}

export async function apiRequest<T>(
  url: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { toast = true, redirectOnUnauthorized = true, ...init } = options;

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    const message = err instanceof Error ? err.message : '网络错误';
    if (toast) showToast(`网络错误:${message}`, 'error');
    throw new ApiError(0, 'network_error', `网络错误:${message}`);
  }

  if (res.status === 401 && redirectOnUnauthorized) {
    redirectToLogin();
  }

  if (!res.ok) {
    const err = await parseError(res);
    if (toast) showToast(err.message, 'error');
    throw err;
  }

  // 204 / 空响应体时返回 undefined。
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    return undefined as T;
  }
}

function jsonHeaders(): HeadersInit {
  return { 'Content-Type': 'application/json' };
}

export function apiGet<T>(url: string, options?: ApiRequestOptions): Promise<T> {
  return apiRequest<T>(url, { ...options, method: 'GET' });
}

export function apiPost<T>(
  url: string,
  body?: unknown,
  options?: ApiRequestOptions,
): Promise<T> {
  // options.body(如 FormData)优先:仅当调用方未显式提供 body 时才序列化 JSON 参数,
  // 否则 FormData 会被 undefined 覆盖导致空请求体(运维页导入快照曾受此影响)。
  const hasOptionBody = options?.body !== undefined;
  return apiRequest<T>(url, {
    ...options,
    method: 'POST',
    headers: options?.headers ?? (hasOptionBody || body === undefined ? undefined : jsonHeaders()),
    body: hasOptionBody ? options.body : body === undefined ? undefined : JSON.stringify(body),
  });
}

export function apiPatch<T>(
  url: string,
  body?: unknown,
  options?: ApiRequestOptions,
): Promise<T> {
  return apiRequest<T>(url, {
    ...options,
    method: 'PATCH',
    headers: body === undefined ? undefined : jsonHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function apiDelete<T>(url: string, options?: ApiRequestOptions): Promise<T> {
  return apiRequest<T>(url, { ...options, method: 'DELETE' });
}

export function apiPut<T>(
  url: string,
  body?: unknown,
  options?: ApiRequestOptions,
): Promise<T> {
  return apiRequest<T>(url, {
    ...options,
    method: 'PUT',
    headers: body === undefined ? undefined : jsonHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export interface ApiListState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * 通用异步加载 hook:封装 loading/error/reload。
 * deps 变化时自动重新加载；传入 initialData 时首屏直接使用服务端数据并跳过首次重复请求。
 */
export function useApi<T>(
  fetcher: () => Promise<T>,
  deps: unknown[] = [],
  options?: { initialData?: T | null },
): ApiListState<T> {
  const hasInitial = options?.initialData !== undefined && options.initialData !== null;
  const [data, setData] = useState<T | null>(hasInitial ? options!.initialData! : null);
  const [loading, setLoading] = useState(!hasInitial);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);
  const latestRequest = useRef(0);
  const skipInitialRef = useRef(hasInitial);
  fetcherRef.current = fetcher;

  const reload = useCallback(async () => {
    // 连续切换筛选条件时，旧请求可能更晚返回。只展示最后一次查询的结果。
    const requestId = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fetcherRef.current();
      if (requestId === latestRequest.current) setData(result);
    } catch (err) {
      if (requestId === latestRequest.current) setError(messageForError(err, '加载失败'));
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (skipInitialRef.current) {
      skipInitialRef.current = false;
      return;
    }
    void reload();
  }, deps);

  return { data, loading, error, reload };
}

export type { ApiRequestOptions as ApiOptions };
