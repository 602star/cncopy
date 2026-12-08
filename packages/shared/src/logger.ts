/**
 * 结构化 JSON 日志（内置深层脱敏、安全 Error 序列化、级别过滤与有界 Sink 钩子）。
 *
 * 公共字段(依据 V1_IMPLEMENTATION_PLAN.md §25.1 & 可观测性设计基线 v1.1):
 * timestamp / level / service / request_id / site_id / project_id /
 * release_id / asset_id / duration_ms / status。
 *
 * 严禁记录完整兑换码、完整 Ticket、Authorization、GitHub Token、
 * Cookie secret、DB 密码、Bark Key。
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  request_id?: string;
  component?: string;
  site_id?: string | number;
  project_id?: string | number;
  release_id?: string | number;
  asset_id?: string | number;
  duration_ms?: number;
  status?: string | number;
  [key: string]: unknown;
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  service: string;
  message: string;
  context: Record<string, unknown>;
}

export type LogSinkListener = (entry: LogEntry) => void;

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE =
  /pass(word|wd)?|secret|token|authorization|cookie|api[_-]?key|bark[_-]?key|private[_-]?key|credential|pepper|session[_-]?id|ticket[_-]?sig/i;

const SENSITIVE_QUERY_PARAM_RE =
  /^(token|key|secret|password|passwd|sig|signature|code|ticket|auth|access_token|device_key)$/i;

const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;

const MAX_DEPTH = 6;
const MAX_STRING_LEN = 2000;
const MAX_STACK_LINES = 12;

export function redactString(input: string): string {
  let out = input.replace(BEARER_RE, '$1 [REDACTED]');
  // 脱敏 URL 中的敏感查询参数
  if (out.includes('?') && (out.startsWith('http://') || out.startsWith('https://') || out.startsWith('/'))) {
    try {
      const dummyBase = out.startsWith('/') ? 'http://local.invalid' : undefined;
      const u = new URL(out, dummyBase);
      let changed = false;
      for (const key of [...u.searchParams.keys()]) {
        if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
          u.searchParams.set(key, '[REDACTED]');
          changed = true;
        }
      }
      if (changed) {
        out = dummyBase ? `${u.pathname}${u.search}${u.hash}` : u.toString();
      }
    } catch {
      // 非标准 URL 原样保留
    }
  }
  if (out.length > MAX_STRING_LEN) {
    out = `${out.slice(0, MAX_STRING_LEN)}…[truncated]`;
  }
  return out;
}

export function serializeError(err: Error): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: err.name || 'Error',
    message: redactString(err.message || ''),
  };
  const code = (err as NodeJS.ErrnoException).code;
  if (typeof code === 'string' || typeof code === 'number') {
    out.code = code;
  }
  if (err.stack) {
    out.stack = redactString(err.stack.split('\n').slice(0, MAX_STACK_LINES).join('\n'));
  }
  return out;
}

export function redactValue(value: unknown, depth = 0, seen?: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return serializeError(value);
  if (typeof value !== 'object') return String(value);

  if (depth >= MAX_DEPTH) return '[MaxDepth]';
  const tracker = seen ?? new WeakSet<object>();
  if (tracker.has(value)) return '[Circular]';
  tracker.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1, tracker));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactValue(v, depth + 1, tracker);
    }
  }
  return out;
}

function minLogLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL ?? '').trim().toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  return 'debug';
}

const g = globalThis as typeof globalThis & { __cncopyLogSink?: LogSinkListener | null };

/**
 * 注册全局日志 Sink（例如有界异步批量写入 system_logs）。
 * 仅在服务端初始化时调用一次；传 null 可卸载。
 */
export function registerLogSink(listener: LogSinkListener | null): void {
  g.__cncopyLogSink = listener;
}

export function createLogger(service: string, base?: LogContext): Logger {
  function log(level: LogLevel, message: string, context?: LogContext): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLogLevel()]) return;

    const timestamp = new Date().toISOString();
    const safeMessage = redactString(message);
    const mergedContext =
      base || context
        ? (redactValue({ ...base, ...context }) as Record<string, unknown>)
        : {};

    const entry = {
      timestamp,
      level,
      service,
      message: safeMessage,
      ...mergedContext,
    };

    const line = JSON.stringify(entry);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);

    const sink = g.__cncopyLogSink;
    if (sink && (level === 'warn' || level === 'error')) {
      try {
        sink({
          timestamp,
          level,
          service,
          message: safeMessage,
          context: mergedContext,
        });
      } catch {
        // Sink 故障绝不能阻塞或中断主流程
      }
    }
  }

  return {
    debug: (m, c) => log('debug', m, c),
    info: (m, c) => log('info', m, c),
    warn: (m, c) => log('warn', m, c),
    error: (m, c) => log('error', m, c),
  };
}
