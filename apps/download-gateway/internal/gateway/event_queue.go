package gateway

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"time"

	"modernc.org/sqlite"
)

// 每个节点单独落盘。业务库忙时只暂停消费，下载完成后入队不必等待业务库写锁。
type eventWriter struct {
	db, queue        *sql.DB
	stop, done, wake chan struct{}
	limit, batchSize int
	flushEvery       time.Duration
	metrics          *metrics
}

func newEventWriter(db *sql.DB, path string, limit, batchSize int, interval time.Duration, m *metrics) (*eventWriter, error) {
	if limit <= 0 {
		limit = defaultEventQueueSize
	}
	if batchSize <= 0 {
		batchSize = defaultEventBatchSize
	}
	if interval <= 0 {
		interval = time.Second
	}
	q, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	q.SetMaxOpenConns(1)
	_, err = q.Exec(`PRAGMA journal_mode=WAL;
 PRAGMA synchronous=NORMAL;
 PRAGMA busy_timeout=50;
 CREATE TABLE IF NOT EXISTS pending(
 event_id TEXT PRIMARY KEY,site INTEGER,asset INTEGER,ticket INTEGER,code INTEGER,
 mode TEXT,channel TEXT,sent INTEGER,origin INTEGER,hit INTEGER,outcome TEXT,
 requests INTEGER,ranges INTEGER,ip TEXT,ua TEXT,country TEXT,city TEXT,asn TEXT,
 started INTEGER,finished INTEGER,ready INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS pending_ready ON pending(ready);
 CREATE TABLE IF NOT EXISTS stats(id INTEGER PRIMARY KEY,n INTEGER NOT NULL);
 INSERT OR IGNORE INTO stats VALUES(1,(SELECT count(*) FROM pending));
 CREATE TRIGGER IF NOT EXISTS pushed AFTER INSERT ON pending BEGIN UPDATE stats SET n=n+1 WHERE id=1;END;
 CREATE TRIGGER IF NOT EXISTS popped AFTER DELETE ON pending BEGIN UPDATE stats SET n=n-1 WHERE id=1;END;`)
	if err != nil {
		q.Close()
		return nil, err
	}
	if err := initEventRecovery(q, limit); err != nil {
		q.Close()
		return nil, err
	}
	e := &eventWriter{db: db, queue: q, limit: limit, batchSize: batchSize, flushEvery: interval, metrics: m, stop: make(chan struct{}), done: make(chan struct{}), wake: make(chan struct{}, 1)}
	var depth int64
	if err = q.QueryRow("SELECT n FROM stats WHERE id=1").Scan(&depth); err != nil {
		q.Close()
		return nil, err
	}
	m.eventQueueDepth.Store(depth)
	if depth > 0 {
		e.wake <- struct{}{}
	}
	go e.loop()
	return e, nil
}

func (e *eventWriter) write(r downloadResult) {
	if e == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	res, err := e.queue.ExecContext(ctx, `INSERT INTO pending(event_id,site,asset,ticket,code,mode,channel,sent,origin,hit,outcome,requests,ranges,ip,ua,country,city,asn,started,finished,queued_at,generation) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,unixepoch(),? WHERE (SELECT n FROM stats WHERE id=1)<?`,
		newRequestID()+newRequestID(), r.siteID, r.assetID, r.ticketID, r.codeID, r.cacheMode, r.channel, r.bytesSent, r.originBytes, r.cacheBytes, r.outcome, r.requests, r.ranges, r.ipHash, r.userAgentClass, r.country, r.city, r.asnOrg, r.startedAt.Unix(), time.Now().Unix(), r.generation, e.limit)
	if err == nil {
		if n, _ := res.RowsAffected(); n == 1 {
			if e.metrics.eventQueueDepth.Add(1) >= int64(e.batchSize) {
				select {
				case e.wake <- struct{}{}:
				default:
				}
			}
			return
		}
	}
	if e.metrics.eventDroppedTotal.Add(1)%1000 == 1 {
		slog.Warn("event_enqueue_failed", "error", err)
	}
}

func (e *eventWriter) load() ([]downloadResult, error) {
	rows, err := e.queue.Query(`SELECT event_id,site,asset,ticket,code,mode,channel,sent,origin,hit,outcome,requests,ranges,ip,ua,country,city,asn,started,finished,generation FROM pending WHERE ready<=unixepoch() ORDER BY ready,rowid LIMIT ?`, e.batchSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var batch []downloadResult
	for rows.Next() {
		var r downloadResult
		var start int64
		err = rows.Scan(&r.eventID, &r.siteID, &r.assetID, &r.ticketID, &r.codeID, &r.cacheMode, &r.channel, &r.bytesSent, &r.originBytes, &r.cacheBytes, &r.outcome, &r.requests, &r.ranges, &r.ipHash, &r.userAgentClass, &r.country, &r.city, &r.asnOrg, &start, &r.finishedAt, &r.generation)
		if err != nil {
			return nil, err
		}
		r.startedAt = time.Unix(start, 0)
		batch = append(batch, r)
	}
	return batch, rows.Err()
}

func (e *eventWriter) deliver(batch []downloadResult) error {
	if err := e.writeBatch(batch); err != nil {
		var sqlErr *sqlite.Error
		if !errors.Is(err, errRestored) && (!errors.As(err, &sqlErr) || sqlErr.Code()&255 != 19) {
			return err
		}
		// 隔离已被删除资产等导致的约束错误，其他事件照常重放。
		if len(batch) > 1 {
			mid := len(batch) / 2
			if err := e.deliver(batch[:mid]); err != nil {
				return err
			}
			return e.deliver(batch[mid:])
		}
		e.metrics.eventFlushErrorsTotal.Add(1)
		reason := "SQLITE_CONSTRAINT"
		if errors.Is(err, errRestored) {
			reason = "RESTORED"
		}
		return e.deferEvent(batch[0].eventID, reason)
	}
	tx, err := e.queue.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare("DELETE FROM pending WHERE event_id=?")
	if err != nil {
		return err
	}
	defer stmt.Close()
	var count int64
	for _, r := range batch {
		res, err := stmt.Exec(r.eventID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		count += n
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	e.metrics.eventQueueDepth.Add(-count)
	return nil
}

func (e *eventWriter) loop() {
	defer close(e.done)
	timer := time.NewTimer(e.flushEvery)
	defer timer.Stop()
	var failures int
	for {
		stopping := false
		select {
		case <-e.stop:
			stopping = true
		case <-e.wake:
			if failures > 0 {
				continue
			}
		case <-timer.C:
		}
		for {
			var depth int64
			if err := e.queue.QueryRow("SELECT n FROM stats WHERE id=1").Scan(&depth); err == nil {
				e.metrics.eventQueueDepth.Store(depth)
			}
			batch, err := e.load()
			if err != nil {
				e.metrics.eventDegraded.Store(1)
			} else {
				e.metrics.eventDegraded.Store(0)
			}
			if err == nil && len(batch) > 0 {
				err = e.deliver(batch)
			}
			if err != nil {
				failures++
				e.metrics.eventFlushErrorsTotal.Add(1)
				slog.Warn("event_batch_retry", "error", err, "failures", failures)
				break
			}
			failures = 0
			if len(batch) < e.batchSize {
				break
			}
		}
		if stopping {
			return
		}
		delay := e.flushEvery
		if failures > 0 {
			delay = min(30*time.Second, 100*time.Millisecond<<min(9, failures-1))
		}
		timer.Reset(delay)
	}
}

// 对上一版持久队列做就地升级。隔离记录保留原事件编号，移出 pending 后释放配额。
func initEventRecovery(q *sql.DB, limit int) error {
	tx, err := q.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	columns := []struct{ name, kind string }{
		{"queued_at", "INTEGER NOT NULL DEFAULT 0"}, {"generation", "INTEGER NOT NULL DEFAULT 0"},
		{"failures", "INTEGER NOT NULL DEFAULT 0"}, {"reason", "TEXT NOT NULL DEFAULT ''"}}
	for _, c := range columns {
		var exists bool
		if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info('pending') WHERE name=?)", c.name).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			if _, err := tx.Exec("ALTER TABLE pending ADD COLUMN " + c.name + " " + c.kind); err != nil {
				return err
			}
		}
	}
	if _, err = tx.Exec(`CREATE TABLE IF NOT EXISTS dead AS SELECT * FROM pending WHERE 0;
 CREATE UNIQUE INDEX IF NOT EXISTS dead_id ON dead(event_id);
 CREATE TABLE IF NOT EXISTS config(capacity INTEGER); DELETE FROM config;`); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO config VALUES(?)", limit); err != nil {
		return err
	}
	return tx.Commit()
}

func (e *eventWriter) deferEvent(id, reason string) error {
	tx, err := e.queue.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec("UPDATE pending SET ready=unixepoch()+3600,failures=failures+1,reason=? WHERE event_id=?", reason, id); err != nil {
		return err
	}
	res, err := tx.Exec("INSERT INTO dead SELECT * FROM pending WHERE event_id=? AND (failures>=3 OR reason='RESTORED')", id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		if _, err = tx.Exec("DELETE FROM pending WHERE event_id=?", id); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	e.metrics.eventQueueDepth.Add(-n)
	return nil
}

// 队列故障只影响统计。票据连接仍为强依赖，队列恢复后自动接回。
func (s *server) startEvents(path string, retry time.Duration) func() {
	open := func() bool {
		w, err := newEventWriter(s.controlDB, path, s.cfg.EventQueueSize, s.cfg.EventBatchSize, s.cfg.EventFlushInterval, s.metrics)
		if err != nil {
			s.metrics.eventDegraded.Store(1)
			slog.Warn("event_queue_degraded", "error", err)
			return false
		}
		s.events.Store(w)
		s.metrics.eventDegraded.Store(0)
		return true
	}
	stop, done := make(chan struct{}), make(chan struct{})
	if open() {
		close(done)
	} else {
		go func() {
			defer close(done)
			timer := time.NewTicker(retry)
			defer timer.Stop()
			for {
				select {
				case <-stop:
					return
				case <-timer.C:
					if open() {
						return
					}
				}
			}
		}()
	}
	return func() { close(stop); <-done; s.events.Swap(nil).Close() }
}
