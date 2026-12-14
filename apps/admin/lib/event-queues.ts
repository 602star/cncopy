import { createConnection, resolveDbFile } from '@cncopy/db';
import { readdirSync } from 'node:fs';
import path from 'node:path';

type Queue = ReturnType<typeof createConnection>;
export interface QueueHealth {
  name: string;
  pending: number;
  oldest: number | null;
  isolated: number;
  replayable: number;
  reasons: string[];
  unavailable: boolean;
}

// 只接受当前控制库的实际队列文件，禁止打开调用者提供的任意路径或符号链接。
function names(control: string) {
  const prefix = path.basename(control) + '.';
  return readdirSync(path.dirname(control), { withFileTypes: true })
    .filter((file) => file.isFile() && file.name.startsWith(prefix))
    .map((file) => file.name.slice(prefix.length))
    .filter((name) => /^(web-(ad|download)|gateway-[a-f0-9]{16})\.db$/.test(name))
    .sort();
}

function withQueue<T>(file: string, run: (q: Queue) => T) {
  const q = createConnection(file);
  try {
    q.pragma('busy_timeout = 100');
    return run(q);
  } finally {
    q.close();
  }
}

export function eventQueues(generation: number, control = resolveDbFile()): QueueHealth[] {
  return names(control).map((name) => {
    try {
      return withQueue(control + '.' + name, (q) => {
        const pending = q
          .prepare('SELECT COUNT(*) pending, min(nullif(queued_at,0)) oldest FROM pending')
          .get() as { pending: number; oldest: number | null };
        const isolated = q
          .prepare(
            "SELECT COUNT(*) isolated, COUNT(*) FILTER(WHERE generation=? AND reason<>'RESTORED') replayable FROM dead",
          )
          .get(generation) as { isolated: number; replayable: number };
        const reasons = q
          .prepare(
            "SELECT reason FROM dead UNION SELECT reason FROM pending WHERE reason<>'' LIMIT 10",
          )
          .pluck()
          .all() as string[];
        return { name, ...pending, ...isolated, reasons, unavailable: false };
      });
    } catch {
      return {
        name,
        pending: 0,
        oldest: null,
        isolated: 0,
        replayable: 0,
        reasons: [],
        unavailable: true,
      };
    }
  });
}

export function replayIsolated(name: string, generation: number, control = resolveDbFile()) {
  if (!names(control).includes(name)) throw new Error('unknown queue');
  return withQueue(control + '.' + name, (q) =>
    q
      .transaction(() => {
        const room = Number(
          q.prepare('SELECT capacity-(SELECT n FROM stats WHERE id=1) FROM config').pluck().get(),
        );
        if (!Number.isSafeInteger(room) || room <= 0) return 0;
        const ids = q
          .prepare(
            "SELECT rowid FROM dead WHERE generation=? AND reason<>'RESTORED' ORDER BY rowid LIMIT ?",
          )
          .pluck()
          .all(generation, Math.min(100, room));
        if (!ids.length) return 0;
        const where = ' WHERE rowid IN (' + ids.map(() => '?').join(',') + ')';
        q.prepare("UPDATE dead SET failures=0,ready=0,reason=''" + where).run(...ids);
        q.prepare('INSERT INTO pending SELECT * FROM dead' + where).run(...ids);
        return q.prepare('DELETE FROM dead' + where).run(...ids).changes;
      })
      .immediate(),
  );
}
