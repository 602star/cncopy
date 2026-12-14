// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createConnection, createDb } from '@cncopy/db';
import { createEventBuffer } from './event-buffer';
import { recordEventsDropped } from '@cncopy/observability';

vi.mock('@cncopy/observability', () => ({
  recordEventsDropped: vi.fn(),
  recordEventFlush: vi.fn(),
  recordEventsFlushed: vi.fn(),
}));

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'file::memory:');
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllEnvs();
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

it('持续锁冲突后重启可重放，已提交未确认的事件保留原编号', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'web-queue-'));
  const options = { file: path.join(dir, 'test.db'), limit: 2 };
  const committed = new Map<string, number>();
  const write = (batch: number[], ids: string[]) =>
    batch.forEach((v, i) => committed.set(ids[i]!, v));
  const first = createEventBuffer<number>(
    'download',
    (batch, ids) => {
      write(batch, ids);
      throw Object.assign(new Error(), { code: 'SQLITE_BUSY' });
    },
    options,
  );
  first.enqueue(1);
  first.enqueue(2);
  first.enqueue(3);
  vi.advanceTimersByTime(5000);
  expect(first.depth()).toBe(2);
  expect(recordEventsDropped).toHaveBeenCalledTimes(1);
  first.close();
  const next = createEventBuffer<number>('download', write, options);
  next.start();
  vi.runAllTimers();
  expect([...committed.values()]).toEqual([1, 2]);
  expect(next.depth()).toBe(0);
  next.close();
  rmSync(dir, { recursive: true, force: true });
});

it('延迟重试的异常事件不阻塞新到的小批量事件', () => {
  const written: number[] = [];
  const queue = createEventBuffer<number>('ad', (batch) => {
    if (batch.includes(1))
      throw Object.assign(new Error(), { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
    written.push(...batch);
  });
  queue.enqueue(1);
  vi.advanceTimersByTime(1100);
  queue.enqueue(2);
  vi.advanceTimersByTime(1000);
  expect(written).toEqual([2]);
  expect(queue.depth()).toBe(1);
  queue.close();
});

it('异常事件连续三次失败后释放容量，数据库切换后不写入旧事件', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'web-dead-'));
  const file = path.join(dir, 'pending.db');
  const pool = createConnection(':memory:');
  const write = vi.fn((rows: number[]) => {
    if (rows.includes(1))
      throw Object.assign(new Error(), { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
  });
  const queue = createEventBuffer<number>('ad', write, {
    file,
    limit: 1,
    control: () => createDb(pool),
  });
  try {
    queue.enqueue(1);
    vi.advanceTimersByTime(7205000);
    expect(write).toHaveBeenCalledTimes(3);
    expect(queue.depth()).toBe(0);
    queue.enqueue(2);
    pool.pragma('user_version=1');
    vi.advanceTimersByTime(1100);
    expect(write).toHaveBeenCalledTimes(3);
    const inspect = createConnection(file);
    expect(inspect.prepare('SELECT reason FROM dead ORDER BY rowid').pluck().all()).toEqual([
      'SQLITE_CONSTRAINT_FOREIGNKEY',
      'RESTORED',
    ]);
    inspect.close();
    queue.enqueue(3);
    vi.advanceTimersByTime(1100);
    expect(write).toHaveBeenLastCalledWith([3], expect.anything());
  } finally {
    queue.close();
    pool.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
