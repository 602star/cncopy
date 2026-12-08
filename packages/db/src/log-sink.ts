import { registerLogSink, type LogEntry } from '@cncopy/shared';
import type { Db } from './client';
import { systemLogs } from './schema';

export interface LogSinkStats {
  queueDepth: number;
  capacity: number;
  enqueuedTotal: number;
  writtenTotal: number;
  droppedTotal: number;
  writeFailuresTotal: number;
  lastFlushAt: string | null;
  lastError: string | null;
}

export interface SystemLogSinkOptions {
  capacity?: number;
  batchSize?: number;
  flushIntervalMs?: number;
}

/**
 * 有界异步批量 SystemLogSink（借鉴 Sub2API OpsSystemLogSink）：
 * - 仅接收 warn/error 重要系统日志（审计日志与登录日志仍独立可靠写入，不走此队列）；
 * - 队列满时按有界策略丢弃并累加 droppedTotal，绝不阻塞主请求或撑爆内存；
 * - 写库失败仅记录 writeFailuresTotal + lastError，不影响业务与 stdout 日志。
 */
export class SystemLogSink {
  private readonly capacity: number;
  private readonly batchSize: number;
  private readonly flushIntervalMs: number;
  private readonly getDb: () => Db;
  private readonly queue: LogEntry[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushing = false;

  private enqueuedTotal = 0;
  private writtenTotal = 0;
  private droppedTotal = 0;
  private writeFailuresTotal = 0;
  private lastFlushAt: string | null = null;
  private lastError: string | null = null;

  constructor(getDb: () => Db, options?: SystemLogSinkOptions) {
    this.getDb = getDb;
    this.capacity = Math.max(50, options?.capacity ?? 2000);
    this.batchSize = Math.max(10, options?.batchSize ?? 50);
    this.flushIntervalMs = Math.max(200, options?.flushIntervalMs ?? 2000);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  enqueue(entry: LogEntry): void {
    if (this.queue.length >= this.capacity) {
      this.droppedTotal += 1;
      return;
    }
    this.queue.push(entry);
    this.enqueuedTotal += 1;
    if (this.queue.length >= this.batchSize) {
      void this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || this.queue.length === 0) return;
    this.flushing = true;
    const batch = this.queue.splice(0, this.batchSize);
    try {
      const db = this.getDb();
      await db.insert(systemLogs).values(
        batch.map((item) => ({
          level: item.level,
          service: item.service,
          message: item.message,
          context: Object.keys(item.context).length > 0 ? item.context : null,
        })),
      );
      this.writtenTotal += batch.length;
      this.lastFlushAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      this.writeFailuresTotal += 1;
      this.droppedTotal += batch.length;
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.flushing = false;
    }
  }

  getStats(): LogSinkStats {
    return {
      queueDepth: this.queue.length,
      capacity: this.capacity,
      enqueuedTotal: this.enqueuedTotal,
      writtenTotal: this.writtenTotal,
      droppedTotal: this.droppedTotal,
      writeFailuresTotal: this.writeFailuresTotal,
      lastFlushAt: this.lastFlushAt,
      lastError: this.lastError,
    };
  }
}

const g = globalThis as typeof globalThis & { __cncopySystemLogSink?: SystemLogSink };

/** 幂等挂载全局 SystemLogSink 到 @cncopy/shared 的 logger。 */
export function attachSystemLogSink(
  getDb: () => Db,
  options?: SystemLogSinkOptions,
): SystemLogSink {
  if (g.__cncopySystemLogSink) return g.__cncopySystemLogSink;
  const sink = new SystemLogSink(getDb, options);
  sink.start();
  registerLogSink((entry) => sink.enqueue(entry));
  g.__cncopySystemLogSink = sink;
  return sink;
}

export function getSystemLogSinkStats(): LogSinkStats | null {
  return g.__cncopySystemLogSink?.getStats() ?? null;
}
