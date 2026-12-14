// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEventBuffer } from './event-buffer';
import { recordEventsDropped } from '@cncopy/observability';

vi.mock('@cncopy/observability', () => ({
  recordEventsDropped: vi.fn(),
  recordEventFlush: vi.fn(),
  recordEventsFlushed: vi.fn(),
}));
vi.mock('@cncopy/shared', () => ({ createLogger: () => ({ warn: vi.fn() }) }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('提前唤醒定时器，突发事件按 500 条分批写入且不重复', () => {
  const written: number[][] = [];
  const queue = createEventBuffer<number>('download', (batch) => written.push(batch));
  const events = Array.from({ length: 5001 }, (_, i) => i);
  events.forEach(queue.enqueue);
  vi.advanceTimersByTime(0);
  expect(written[0]).toHaveLength(500);
  vi.runAllTimers();
  expect(written.flat()).toEqual(events);
  expect(written.every((b) => b.length <= 500)).toBe(true);
  expect(queue.depth()).toBe(0);
});

it('小批量延迟一秒，临时锁冲突后重试成功', () => {
  const write = vi.fn().mockImplementationOnce(() => {
    throw new Error('query', { cause: Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' }) });
  });
  const queue = createEventBuffer<number>('ad', write);
  queue.enqueue(1);
  vi.advanceTimersByTime(999);
  expect(write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(queue.depth()).toBe(1);
  vi.runAllTimers();
  expect(write).toHaveBeenCalledTimes(2);
  expect(recordEventsDropped).not.toHaveBeenCalled();
  expect(queue.depth()).toBe(0);
});

it('锁重试有上限，队列溢出和最终失败分别计量，后续批次仍能写入', () => {
  let attempts = 0;
  const queue = createEventBuffer<number>('download', () => {
    if (++attempts <= 3) throw Object.assign(new Error(), { code: 'SQLITE_LOCKED' });
  });
  for (let i = 0; i <= 10000; i++) queue.enqueue(i);
  expect(queue.depth()).toBe(10000);
  vi.runAllTimers();
  expect(recordEventsDropped).toHaveBeenCalledWith('web', 1);
  expect(recordEventsDropped).toHaveBeenCalledWith('web', 500);
  expect(attempts).toBe(22);
  expect(queue.depth()).toBe(0);
});
