/**
 * 结构化 JSON 日志最小实现。
 *
 * 公共字段(依据 V1_IMPLEMENTATION_PLAN.md §25.1):
 * timestamp / level / service / request_id / site_id / project_id /
 * release_id / asset_id / duration_ms / status。
 *
 * 严禁记录完整兑换码、完整 Ticket、Authorization、GitHub Token、
 * Cookie secret、DB 密码。
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  request_id?: string;
  site_id?: string | number;
  project_id?: string | number;
  release_id?: string | number;
  asset_id?: string | number;
  duration_ms?: number;
  status?: string | number;
  [key: string]: unknown;
}

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}

export function createLogger(service: string, base?: LogContext): Logger {
  function log(level: LogLevel, message: string, context?: LogContext): void {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service,
      message,
      ...base,
      ...context,
    };
    const line = JSON.stringify(entry);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  }

  return {
    debug: (m, c) => log('debug', m, c),
    info: (m, c) => log('info', m, c),
    warn: (m, c) => log('warn', m, c),
    error: (m, c) => log('error', m, c),
  };
}
