import { randomUUID } from 'node:crypto';
import { createConnection, resolveDbFile, sql, type Db } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import { recordEventFlush, recordEventsDropped, recordEventsFlushed } from '@cncopy/observability';

const logger = createLogger('web');
const BATCH_SIZE = 500;
type Row = { id: string; payload: string; generation: number };

/** 统计先落独立 SQLite 文件，业务库提交后才删除。event_id 让提交后崩溃也能安全重放。 */
export function createEventBuffer<T>(
  kind: 'download' | 'ad',
  write: (batch: T[], ids: string[]) => void,
  options: { file?: string; limit?: number; control?: () => Db } = {},
) {
  let db: ReturnType<typeof createConnection> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expedited = false;
  let failures = 0;
  let batchSize = BATCH_SIZE;
  const limit = options.limit ?? 100_000;

  const generation = () =>
    options.control?.().get<{ user_version: number }>(sql`PRAGMA user_version`)?.user_version ?? 0;
  function queue() {
    if (db) return db;
    const control = resolveDbFile();
    const conn = createConnection(
      options.file ?? (control === ':memory:' ? control : control + '.web-' + kind + '.db'),
    );
    try {
      conn.pragma('busy_timeout = 50');
      conn.exec(`
        CREATE TABLE IF NOT EXISTS pending(id TEXT PRIMARY KEY, payload TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS pending_ready ON pending(ready);
        CREATE TABLE IF NOT EXISTS stats(id INTEGER PRIMARY KEY,n INTEGER NOT NULL);
        INSERT OR IGNORE INTO stats VALUES(1,(SELECT COUNT(*) FROM pending));
        CREATE TRIGGER IF NOT EXISTS pending_added AFTER INSERT ON pending BEGIN UPDATE stats SET n=n+1 WHERE id=1; END;
        CREATE TRIGGER IF NOT EXISTS pending_removed AFTER DELETE ON pending BEGIN UPDATE stats SET n=n-1 WHERE id=1; END;
      `);
      conn
        .transaction(() => {
          const existing = conn
            .prepare('SELECT name FROM pragma_table_info(?)')
            .pluck()
            .all('pending');
          for (const [name, type] of Object.entries({
            queued_at: 'INTEGER NOT NULL DEFAULT 0',
            generation: 'INTEGER NOT NULL DEFAULT 0',
            failures: 'INTEGER NOT NULL DEFAULT 0',
            reason: "TEXT NOT NULL DEFAULT ''",
          })) {
            if (!existing.includes(name))
              conn.exec(`ALTER TABLE pending ADD COLUMN ${name} ${type}`);
          }
          conn.exec(`CREATE TABLE IF NOT EXISTS dead AS SELECT * FROM pending WHERE 0;
          CREATE UNIQUE INDEX IF NOT EXISTS dead_id ON dead(id);
          CREATE TABLE IF NOT EXISTS config(capacity INTEGER);
          DELETE FROM config;`);
          conn.prepare('INSERT INTO config VALUES(?)').run(limit);
        })
        .immediate();
    } catch (error) {
      conn.close();
      throw error;
    }
    db = conn;
    return conn;
  }

  function depth() {
    return Number(queue().prepare('SELECT n FROM stats WHERE id=1').pluck().get());
  }
  function schedule(delay: number, urgent = false) {
    if (timer && (!urgent || expedited || failures)) return;
    if (timer) clearTimeout(timer);
    expedited = urgent;
    timer = setTimeout(flush, delay);
    timer.unref?.();
  }
  function flush() {
    timer = undefined;
    expedited = false;
    let rows: Row[] = [];
    try {
      const conn = queue();
      rows = conn
        .prepare(
          'SELECT id,payload,generation FROM pending WHERE ready<=? ORDER BY ready,rowid LIMIT ?',
        )
        .all(Date.now(), batchSize) as Row[];
      if (!rows.length) {
        const next = conn.prepare('SELECT min(ready) FROM pending').pluck().get();
        if (typeof next === 'number') schedule(Math.min(1000, Math.max(100, next - Date.now())));
        return;
      }
      const ids = rows.map((r) => r.id);
      const commit = () => {
        // Reserve only the statistics file before checking the restore generation.
        if (options.control?.().get(sql`SELECT 1 FROM pragma_database_list WHERE name='analytics'`)) {
          options.control().run(sql`UPDATE analytics.cncopy_storage SET id=id WHERE 0`);
        }
        const current = generation();
        if (rows.some((row) => row.generation !== current))
          throw Object.assign(new Error('restore'), { code: 'RESTORED', current });
        write(
          rows.map(
            (row) =>
              JSON.parse(row.payload, (key, v) => (key === 'created_at' ? new Date(v) : v)) as T,
          ),
          ids,
        );
      };
      if (options.control) options.control().transaction(commit, { behavior: 'deferred' });
      else commit();
      conn
        .prepare('DELETE FROM pending WHERE id IN (' + ids.map(() => '?').join(',') + ')')
        .run(...ids);
      failures = 0;
      batchSize = BATCH_SIZE;
      recordEventFlush('web', 'success');
      recordEventsFlushed('web', rows.length);
      if (depth()) schedule(0, true);
    } catch (error) {
      recordEventFlush('web', 'failed');
      const cause = error instanceof Error ? (error.cause ?? error) : error;
      const code = String((cause as { code?: string } | null)?.code ?? '');
      // 永久不符合外键的事件单独延迟，避免阻塞后续正常事件。
      if (code === 'RESTORED') {
        try {
          // 恢复前的积压可能有数万条，整批隔离，避免对每条事件二分重试。
          const current = (cause as { current: number }).current;
          const conn = queue();
          const ids = rows.filter((r) => r.generation !== current).map((r) => r.id);
          const where = ' WHERE id IN (' + ids.map(() => '?').join(',') + ')';
          conn
            .transaction(() => {
              conn.prepare("UPDATE pending SET reason='RESTORED'" + where).run(...ids);
              conn.prepare('INSERT INTO dead SELECT * FROM pending' + where).run(...ids);
              conn.prepare('DELETE FROM pending' + where).run(...ids);
            })
            .immediate();
          batchSize = BATCH_SIZE;
          schedule(0);
          return;
        } catch {
          /* 本地队列繁忙，保留原数据重试 */
        }
      }
      if (code.startsWith('SQLITE_CONSTRAINT') || error instanceof SyntaxError) {
        if (rows.length > 1) {
          batchSize = Math.max(1, Math.floor(rows.length / 2));
          schedule(0);
          return;
        }
        if (rows[0]) {
          try {
            const conn = queue();
            const reason = code || 'INVALID_JSON';
            const id = rows[0].id;
            conn
              .transaction(() => {
                conn
                  .prepare('UPDATE pending SET failures=failures+1,reason=?,ready=? WHERE id=?')
                  .run(reason, Date.now() + 3600000, id);
                const moved = conn
                  .prepare('INSERT INTO dead SELECT * FROM pending WHERE id=? AND failures>=3')
                  .run(id);
                if (moved.changes) conn.prepare('DELETE FROM pending WHERE id=?').run(id);
              })
              .immediate();
            logger.warn('event_deferred', { kind, reason });
            batchSize = BATCH_SIZE;
            schedule(0);
            return;
          } catch {
            /* 仍在队列内，走退避 */
          }
        }
      }
      failures++;
      if (failures === 1 || failures % 20 === 0)
        logger.warn('event_flush_retry', { kind, code, failures });
      schedule(Math.min(30000, 100 * 2 ** Math.min(9, failures - 1)));
    }
  }
  function enqueue(event: T) {
    try {
      const result = queue()
        .prepare(
          'INSERT INTO pending(id,payload,queued_at,generation) SELECT ?,?,unixepoch(),? WHERE (SELECT n FROM stats WHERE id=1)<?',
        )
        .run(randomUUID(), JSON.stringify(event), generation(), limit);
      if (!result.changes) throw new Error('queue full');
      schedule(1000);
      if (!expedited && !failures && depth() >= BATCH_SIZE) schedule(0, true);
    } catch {
      recordEventsDropped('web', 1);
      logger.warn('event_enqueue_failed', { kind });
    }
  }
  function start() {
    schedule(0, true);
  }
  let watch: ReturnType<typeof setInterval> | undefined;
  function watchReplay() {
    start();
    // 后台重放隔离事件时，即使前台没有新请求也能消费。
    watch ??= setInterval(() => {
      if (!timer) start();
    }, 5000);
    watch.unref?.();
  }
  function close() {
    clearInterval(watch);
    watch = undefined;
    clearTimeout(timer);
    timer = undefined;
    db?.close();
    db = undefined;
  }
  return { enqueue, depth, start, watchReplay, close };
}
