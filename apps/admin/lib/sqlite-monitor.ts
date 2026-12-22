import { analyticsPath } from '@cncopy/db';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { findRepoRoot } from '@cncopy/shared';

const run = promisify(execFile);
const windowMs = 900_000;

interface Sample {
  at: number;
  size: number;
  wal?: number;
  counter: { id: string; changes: number } | null;
  lock: { busy: boolean; ms: number | null } | null;
  web: { at: number; queries: number; slow: number; locks: number; threshold: number } | null;
  queues: {
    name: string;
    pending: number | null;
    isolated: number | null;
    firstAt: number | null;
  }[];
}

export async function sampleSqlite(file: string): Promise<Sample> {
  const script = path.join(findRepoRoot(process.cwd()), 'deploy/scripts/sqlite-monitor.py');
  const { stdout } = await run('python3', ['-I', '-B', script, file], {
    timeout: 3000,
    maxBuffer: 65536,
  });
  return JSON.parse(stdout);
}

export class SqliteHistory {
  private samples: Sample[] = [];
  private sizes: { at: number; size: number }[] = [];

  add(sample: Sample) {
    const { at, size } = sample;
    if (at <= (this.samples.at(-1)?.at ?? 0)) {
      this.samples = [];
      this.sizes = [];
    }
    this.samples.push(sample);
    this.samples = this.samples.filter((s) => s.at >= at - windowMs).slice(-181);
    // 保留一天的稀疏基线；队列与查询明细不落盘。
    if (at - (this.sizes.at(-1)?.at ?? -Infinity) >= 300_000) this.sizes.push({ at, size });
    this.sizes = this.sizes.filter((s) => s.at >= at - 86_400_000).slice(-289);
  }

  snapshot(now = Date.now()) {
    const last = this.samples.at(-1);
    if (!last || now < last.at || now - last.at > 15000) return null;
    const waits: number[] = [];
    let busy = 0,
      commits = 0,
      elapsed = 0;
    const trend = this.samples.map((s, i) => {
      if (s.lock?.busy) busy++;
      if (s.lock?.ms != null) waits.push(s.lock.ms);
      const prev = this.samples[i - 1];
      let rate = null;
      // 跳过丢样、重建/重置 WAL 和跨越 32 位计数器回绕的区间。
      if (prev?.counter && s.counter && s.counter.id === prev.counter.id) {
        const delta = s.counter.changes - prev.counter.changes;
        const dt = s.at - prev.at;
        if (delta >= 0 && dt >= 1000 && dt <= 15000) {
          commits += delta;
          elapsed += dt;
          rate = (delta * 1000) / dt;
        }
      }
      return { at: s.at, rate };
    });
    waits.sort((a, b) => a - b);
    const baseline = this.sizes[0] ?? last;
    const web = last.web;
    const staleMs = Math.max(
      180000,
      (Number(process.env.OBSERVABILITY_SAMPLE_INTERVAL_MS) || 60000) * 3,
    );
    return {
      at: last.at,
      trend,
      elapsed,
      current: trend.at(-1)?.rate ?? null,
      average: elapsed ? (commits * 1000) / elapsed : null,
      p99: waits[Math.ceil(waits.length * 0.99) - 1] ?? null,
      successes: waits.length,
      busy,
      lockAvailable: !!last.lock,
      size: last.size,
      wal: last.wal ?? 0,
      growth: last.size - baseline.size,
      since: baseline.at,
      queues: last.queues,
      web: web && now >= web.at && now - web.at <= staleMs ? web : null,
    };
  }
}

export type SqliteReport = NonNullable<ReturnType<SqliteHistory['snapshot']>>;
const state = globalThis as typeof globalThis & {
  __cncopySqliteHistory?: SqliteHistory;
  __cncopyAnalyticsHistory?: SqliteHistory;
};

export function startSqliteMonitor(file: string) {
  if (
    state.__cncopySqliteHistory ||
    file === ':memory:' ||
    process.env.NODE_ENV === 'test' ||
    process.env.NEXT_PHASE === 'phase-production-build'
  )
    return;
  const history = (state.__cncopySqliteHistory = new SqliteHistory());
  const aux = analyticsPath(file);
  const analytics = (state.__cncopyAnalyticsHistory = new SqliteHistory());
  let active = false;
  async function tick() {
    if (active) return;
    active = true;
    try {
      history.add(await sampleSqlite(file));
      if (existsSync(aux)) analytics.add(await sampleSqlite(aux));
    } catch {
      // 观测进程异常时保留短暂容错，超时后 UI 明确显示数据不可用。
    } finally {
      active = false;
    }
  }
  void tick();
  setInterval(() => void tick(), 5000).unref();
}

export function sqliteReport() {
  return state.__cncopySqliteHistory?.snapshot() ?? null;
}

export function analyticsReport() {
  return state.__cncopyAnalyticsHistory?.snapshot() ?? null;
}
