import { createLogger } from '@cncopy/shared';
import { recordEventFlush, recordEventsDropped, recordEventsFlushed } from '@cncopy/observability';

const logger = createLogger('web');
const BATCH_SIZE = 500;
const MAX_PENDING = 10_000;
const RETRY_MS = [100, 500];

/** 同步 SQLite 每次只写一批，批次间让出事件循环。满批提前唤醒，锁冲突时保留队首重试。 */
export function createEventBuffer<T>(kind: 'download' | 'ad', write: (batch: T[]) => void) {
  const pending: T[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  let overflow = 0;

  function flush() {
    timer = undefined;
    if (overflow) {
      logger.warn('event_buffer_overflow', { kind, count: overflow });
      overflow = 0;
    }
    const batch = pending.slice(0, BATCH_SIZE);
    try {
      write(batch);
    } catch (error) {
      recordEventFlush('web', 'failed');
      // Drizzle 把 SQLite 异常包装为 cause。仅重试可恢复的锁竞争，避免重复写入。
      const cause = error instanceof Error ? (error.cause ?? error) : error;
      const code = String((cause as { code?: string } | null)?.code ?? '');
      const delay = RETRY_MS[retries];
      if (delay !== undefined && /^SQLITE_(BUSY|LOCKED)/.test(code)) {
        retries++;
        timer = setTimeout(flush, delay);
        return;
      }
      recordEventsDropped('web', batch.length);
      logger.warn('event_flush_failed', {
        kind,
        count: batch.length,
        retries,
        error: cause instanceof Error ? cause.message : String(cause),
      });
      advance(batch.length);
      return;
    }
    recordEventFlush('web', 'success');
    recordEventsFlushed('web', batch.length);
    advance(batch.length);
  }

  function advance(count: number) {
    pending.splice(0, count);
    retries = 0;
    if (pending.length) timer = setTimeout(flush, 0);
  }

  function enqueue(event: T) {
    if (pending.length >= MAX_PENDING) {
      overflow++;
      recordEventsDropped('web', 1);
      return;
    }
    pending.push(event);
    if (pending.length === BATCH_SIZE && !retries) {
      clearTimeout(timer);
      timer = setTimeout(flush, 0);
    } else if (!timer) {
      timer = setTimeout(flush, 1000);
    }
  }

  return { enqueue, depth: () => pending.length };
}
