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
	res, err := e.queue.ExecContext(ctx, `INSERT INTO pending SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0 WHERE (SELECT n FROM stats WHERE id=1)<?`,
		newRequestID()+newRequestID(), r.siteID, r.assetID, r.ticketID, r.codeID, r.cacheMode, r.channel, r.bytesSent, r.originBytes, r.cacheBytes, r.outcome, r.requests, r.ranges, r.ipHash, r.userAgentClass, r.country, r.city, r.asnOrg, r.startedAt.Unix(), time.Now().Unix(), e.limit)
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
	rows, err := e.queue.Query(`SELECT event_id,site,asset,ticket,code,mode,channel,sent,origin,hit,outcome,requests,ranges,ip,ua,country,city,asn,started,finished FROM pending WHERE ready<=unixepoch() ORDER BY ready,rowid LIMIT ?`, e.batchSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var batch []downloadResult
	for rows.Next() {
		var r downloadResult
		var start int64
		err = rows.Scan(&r.eventID, &r.siteID, &r.assetID, &r.ticketID, &r.codeID, &r.cacheMode, &r.channel, &r.bytesSent, &r.originBytes, &r.cacheBytes, &r.outcome, &r.requests, &r.ranges, &r.ipHash, &r.userAgentClass, &r.country, &r.city, &r.asnOrg, &start, &r.finishedAt)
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
		if !errors.As(err, &sqlErr) || sqlErr.Code()&255 != 19 {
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
		_, err = e.queue.Exec("UPDATE pending SET ready=unixepoch()+3600 WHERE event_id=?", batch[0].eventID)
		return err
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
			batch, err := e.load()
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
