package gateway

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// testEventSchema 创建含 download_sessions / download_events 表(真实列名)的临时 SQLite。
func testEventSchema() string {
	return `
	CREATE TABLE download_sessions (
		id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE,
		site_id INTEGER NOT NULL,
		asset_id INTEGER NOT NULL,
		ticket_id INTEGER,
		code_id INTEGER,
		cache_mode TEXT,
		started_at INTEGER,
		completed_at INTEGER,
		request_count INTEGER NOT NULL DEFAULT 0,
		range_count INTEGER NOT NULL DEFAULT 0,
		bytes_sent INTEGER NOT NULL DEFAULT 0,
		origin_bytes INTEGER NOT NULL DEFAULT 0,
		cache_hit_bytes INTEGER NOT NULL DEFAULT 0,
		outcome TEXT,
		ip_hash TEXT,
		user_agent_class TEXT,
		country TEXT,
		city TEXT,
		asn_org TEXT,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE download_events (
		id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE,
		site_id INTEGER NOT NULL,
		asset_id INTEGER NOT NULL,
		channel TEXT NOT NULL,
		code_id INTEGER,
		ticket_id INTEGER,
		cache_status TEXT,
		bytes_sent INTEGER NOT NULL DEFAULT 0,
		ip_hash TEXT,
		created_at INTEGER NOT NULL
	);`
}

// testEventDB 创建临时事件库并返回 db / 批量 writer / 指标。
func testEventDB(t *testing.T) (*sql.DB, *eventWriter, *metrics) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "events.db")
	dsn := path + "?_busy_timeout=5000&_journal_mode=WAL"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		t.Fatalf("open test event db: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	if _, err := db.Exec(testEventSchema()); err != nil {
		t.Fatalf("create event schema: %v", err)
	}
	m := &metrics{}
	ew, err := newEventWriter(db, path+".queue", 256, 64, 50*time.Millisecond, m)
	if err != nil {
		t.Fatal(err)
	}
	return db, ew, m
}

func TestEventWriteFields(t *testing.T) {
	db, ew, _ := testEventDB(t)

	ew.write(downloadResult{
		siteID:      1,
		assetID:     7,
		ticketID:    42,
		codeID:      9,
		cacheMode:   "HIT",
		channel:     "direct",
		bytesSent:   123456,
		originBytes: 0,
		cacheBytes:  123456,
		outcome:     "success",
		requests:    1,
		ranges:      1,
		ipHash:      "abc123",
		city:        "上海",
		asnOrg:      "China Telecom",
		startedAt:   time.Now().Add(-time.Second),
	})
	ew.Close() // 同步排空并落库

	var cacheMode, outcome, ipHash string
	var city, asnOrg sql.NullString
	var bytesSent, originBytes int64
	if err := db.QueryRow(
		`SELECT cache_mode, outcome, ip_hash, city, asn_org, bytes_sent, origin_bytes FROM download_sessions`).Scan(
		&cacheMode, &outcome, &ipHash, &city, &asnOrg, &bytesSent, &originBytes,
	); err != nil {
		t.Fatalf("query download_sessions: %v", err)
	}
	if cacheMode != "HIT" || outcome != "success" || ipHash != "abc123" {
		t.Fatalf("session fields mismatch: cache_mode=%q outcome=%q ip_hash=%q", cacheMode, outcome, ipHash)
	}
	if !city.Valid || city.String != "上海" || !asnOrg.Valid || asnOrg.String != "China Telecom" {
		t.Fatalf("geo fields mismatch: city=%v asn_org=%v", city, asnOrg)
	}
	if bytesSent != 123456 || originBytes != 0 {
		t.Fatalf("session bytes mismatch: bytes_sent=%d origin_bytes=%d", bytesSent, originBytes)
	}

	var channel, cacheStatus string
	var evBytes int64
	if err := db.QueryRow(
		`SELECT channel, cache_status, bytes_sent FROM download_events`).Scan(
		&channel, &cacheStatus, &evBytes,
	); err != nil {
		t.Fatalf("query download_events: %v", err)
	}
	if channel != "direct" || cacheStatus != "HIT" || evBytes != 123456 {
		t.Fatalf("event fields mismatch: channel=%q cache_status=%q bytes_sent=%d", channel, cacheStatus, evBytes)
	}
}

func TestEventWriteBatch(t *testing.T) {
	db, ew, _ := testEventDB(t)

	const n = 100
	for i := 0; i < n; i++ {
		ew.write(downloadResult{
			siteID:    int64(i%3) + 1,
			assetID:   int64(i) + 1,
			ticketID:  int64(i) + 100,
			codeID:    int64(i) + 200,
			cacheMode: "HIT",
			channel:   "direct",
			bytesSent: int64(i) * 10,
			outcome:   "success",
			requests:  1,
			ranges:    1,
			ipHash:    "abc",
			startedAt: time.Now(),
		})
	}
	ew.Close() // 同步排空并落库(含多次批量 flush)

	var sessions, events int
	if err := db.QueryRow(`SELECT COUNT(*) FROM download_sessions`).Scan(&sessions); err != nil {
		t.Fatalf("count sessions: %v", err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM download_events`).Scan(&events); err != nil {
		t.Fatalf("count events: %v", err)
	}
	if sessions != n || events != n {
		t.Fatalf("expected %d sessions/events, got %d/%d", n, sessions, events)
	}
}

func TestEventWriteNullAssociations(t *testing.T) {
	db, ew, _ := testEventDB(t)

	// ticketID/codeID 为 0 → 写入 NULL。
	ew.write(downloadResult{
		siteID:    2,
		assetID:   3,
		cacheMode: "MISS",
		channel:   "direct",
		outcome:   "DIGEST_FAIL",
		requests:  1,
		startedAt: time.Now(),
	})
	ew.Close()

	var ticketID, codeID sql.NullInt64
	if err := db.QueryRow(`SELECT ticket_id, code_id FROM download_sessions`).Scan(&ticketID, &codeID); err != nil {
		t.Fatalf("query: %v", err)
	}
	if ticketID.Valid || codeID.Valid {
		t.Fatalf("expected NULL ticket_id/code_id, got ticket_id.Valid=%v code_id.Valid=%v", ticketID.Valid, codeID.Valid)
	}
}

// TestEventWriteQueueFullDrops 验证队列满时入队即丢弃并计数(主路径不阻塞)。
func TestEventWriteQueueFullDrops(t *testing.T) {
	m := &metrics{}
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ew, err := newEventWriter(db, ":memory:", 1, 64, time.Hour, m)
	if err != nil {
		t.Fatal(err)
	}
	defer ew.Close()
	ew.write(downloadResult{siteID: 1}) // 入队成功,队列深度 → 1
	ew.write(downloadResult{siteID: 2}) // 队列满,应被丢弃
	if m.eventDroppedTotal.Load() != 1 {
		t.Fatalf("expected 1 drop, got %d", m.eventDroppedTotal.Load())
	}
	if m.eventQueueDepth.Load() != 1 {
		t.Fatalf("expected queue depth 1, got %d", m.eventQueueDepth.Load())
	}
}

// TestEventWriteFlushError 验证写库失败时批量 flush 记错误且不 panic。
func TestEventWriteFlushError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events.db")
	db, err := sql.Open("sqlite", path+"?_busy_timeout=5000")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if _, err := db.Exec(testEventSchema()); err != nil {
		t.Fatalf("schema: %v", err)
	}
	m := &metrics{}
	ew, err := newEventWriter(db, path+".queue", 64, 16, 50*time.Millisecond, m)
	if err != nil {
		t.Fatal(err)
	}
	db.Close() // 让后续 flush 失败

	ew.write(downloadResult{siteID: 1, assetID: 1, channel: "direct", startedAt: time.Now()})
	ew.Close() // 排空并 flush(失败,计数)

	if m.eventFlushErrorsTotal.Load() == 0 {
		t.Fatal("expected flush errors to be counted")
	}
}

func TestClientIP(t *testing.T) {
	cases := []struct {
		name       string
		remoteAddr string
		xff        string
		xrip       string
		want       string
	}{
		{"trusted proxy xff first hop", "10.0.0.5:1234", "1.2.3.4, 10.0.0.5", "", "1.2.3.4"},
		{"trusted loopback proxy xff", "127.0.0.1:9999", "203.0.113.7", "", "203.0.113.7"},
		{"trusted proxy xff empty falls back to xrip", "192.168.1.1:8080", "", "198.51.100.2", "198.51.100.2"},
		{"untrusted direct ignores xff", "203.0.113.9:5555", "1.2.3.4", "", "203.0.113.9"},
		{"trusted proxy no headers falls back to remote", "10.0.0.5:1234", "", "", "10.0.0.5"},
		{"xff leading comma skips empty first", "10.0.0.5:1234", ", 1.2.3.4", "", "1.2.3.4"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/d/x", nil)
			r.RemoteAddr = c.remoteAddr
			if c.xff != "" {
				r.Header.Set("X-Forwarded-For", c.xff)
			}
			if c.xrip != "" {
				r.Header.Set("X-Real-IP", c.xrip)
			}
			if got := clientIP(r); got != c.want {
				t.Fatalf("clientIP() = %q, want %q", got, c.want)
			}
		})
	}
}

func TestIsTrustedProxy(t *testing.T) {
	trusted := []string{"127.0.0.1:80", "10.1.2.3:443", "192.168.0.1:1", "172.16.0.1:80", "[::1]:8080"}
	untrusted := []string{"1.2.3.4:80", "8.8.8.8:443", "203.0.113.5:1234"}
	for _, a := range trusted {
		if !isTrustedProxy(a) {
			t.Errorf("isTrustedProxy(%q) = false, want true", a)
		}
	}
	for _, a := range untrusted {
		if isTrustedProxy(a) {
			t.Errorf("isTrustedProxy(%q) = true, want false", a)
		}
	}
}

func TestHashIP(t *testing.T) {
	if hashIP("1.2.3.4") == "" {
		t.Fatal("hashIP returned empty")
	}
	if hashIP("") == "" {
		t.Fatal("hashIP should not return empty for empty input")
	}
	// 同输入稳定。
	if hashIP("1.2.3.4") != hashIP("1.2.3.4") {
		t.Fatal("hashIP not deterministic")
	}
}

func TestEventQueueReplayAfterCommitAndBeforeAck(t *testing.T) {
	path := filepath.Join(t.TempDir(), "db.sqlite")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(testEventSchema()); err != nil {
		t.Fatal(err)
	}
	q := path + ".queue"
	first, err := newEventWriter(db, q, 16, 16, time.Hour, &metrics{})
	if err != nil {
		t.Fatal(err)
	}
	first.write(downloadResult{siteID: 1, assetID: 1, startedAt: time.Now(), channel: "direct", bytesSent: 999})
	batch, err := first.load()
	if err != nil || len(batch) != 1 {
		t.Fatal(err)
	}
	if err := first.writeBatch(batch); err != nil {
		t.Fatal(err)
	}
	first.write(downloadResult{siteID: 2, assetID: 2, startedAt: time.Now(), channel: "direct", bytesSent: 1})
	db.Close()
	first.Close()
	db, err = sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	next, err := newEventWriter(db, q, 16, 16, time.Hour, &metrics{})
	if err != nil {
		t.Fatal(err)
	}
	next.Close()
	if next.metrics.eventQueueDepth.Load() != 0 {
		t.Fatal("pending rows after replay")
	}
	for _, table := range []string{"download_events", "download_sessions"} {
		var rows, total int
		if err := db.QueryRow("SELECT count(*),sum(bytes_sent) FROM "+table).Scan(&rows, &total); err != nil || rows != 2 || total != 1000 {
			t.Fatalf("%s rows=%d total=%d: %v", table, rows, total, err)
		}
	}
}

func TestEventQueueIsolatesAndFencesRestore(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "control.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(testEventSchema() + `CREATE TRIGGER reject_bad BEFORE INSERT ON download_events WHEN NEW.asset_id=7 BEGIN SELECT RAISE(ABORT,'bad'); END;`); err != nil {
		t.Fatal(err)
	}
	w, err := newEventWriter(db, ":memory:", 8, 8, time.Hour, &metrics{})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	w.write(downloadResult{assetID: 7, startedAt: time.Now()})
	w.write(downloadResult{assetID: 8, startedAt: time.Now()})
	for i := 0; i < 3; i++ {
		if _, err := w.queue.Exec("UPDATE pending SET ready=0"); err != nil {
			t.Fatal(err)
		}
		batch, err := w.load()
		if err != nil || len(batch) == 0 {
			t.Fatal(i, err)
		}
		if err = w.deliver(batch); err != nil {
			t.Fatal(err)
		}
	}
	if w.metrics.eventQueueDepth.Load() != 0 {
		t.Fatal("bad row not isolated")
	}
	w.write(downloadResult{assetID: 9, startedAt: time.Now()})
	if _, err = db.Exec("PRAGMA user_version=1"); err != nil {
		t.Fatal(err)
	}
	batch, err := w.load()
	if err != nil {
		t.Fatal(err)
	}
	if err = w.deliver(batch); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = w.queue.QueryRow("SELECT COUNT(*) FROM dead WHERE (failures=3 AND reason='SQLITE_CONSTRAINT') OR reason='RESTORED'").Scan(&count); err != nil || count != 2 {
		t.Fatal(count, err)
	}
	if err = db.QueryRow("SELECT COUNT(*) FROM download_sessions").Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
}

func TestQueueOutageStillChargesAndRecovers(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.controlDB = s.ticketDB
	dir := filepath.Join(t.TempDir(), "unavailable")
	stop := s.startEvents(filepath.Join(dir, "queue.db"), 10*time.Millisecond)
	defer stop()
	if s.metrics.eventDegraded.Load() != 1 {
		t.Fatal("queue should be degraded")
	}
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) { return fakeOriginResponse(200, originBody), nil })}
	if got := resumeRequest(t, s, "", ""); got.Code != 200 {
		t.Fatal(got)
	}
	if s.metrics.quotaReserved.Load() != 1 || s.metrics.quotaConfirmed.Load() != 1 || s.metrics.eventDroppedTotal.Load() != 1 {
		t.Fatal("degraded download lost quota accounting")
	}
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	until := time.Now().Add(2 * time.Second)
	for s.metrics.eventDegraded.Load() != 0 && time.Now().Before(until) {
		time.Sleep(10 * time.Millisecond)
	}
	if s.events.Load() == nil {
		t.Fatal("queue did not recover")
	}
}

func TestEventTransactionLocksBeforeReadingGeneration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.db")
	db, err := openEventDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TABLE fixture(n INTEGER)"); err != nil {
		t.Fatal(err)
	}
	writer, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5)")
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	var generation int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&generation); err != nil {
		t.Fatal(err)
	}
	if _, err = writer.Exec("INSERT INTO fixture VALUES(1)"); err == nil {
		t.Fatal("concurrent commit invalidated event snapshot")
	}
	if _, err = tx.Exec("INSERT INTO fixture VALUES(2)"); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if _, err = writer.Exec("INSERT INTO fixture VALUES(3)"); err != nil {
		t.Fatal(err)
	}
}

func TestSplitEventReconnect(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "cncopy.db")
	const pair = "CREATE TABLE cncopy_storage(id TEXT PRIMARY KEY); INSERT INTO cncopy_storage VALUES ('pair');"
	for file, schema := range map[string]string{path: pair, filepath.Join(dir, "analytics.db"): pair + testEventSchema()} {
		db, err := sql.Open("sqlite", file)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec(schema); err != nil {
			t.Fatal(err)
		}
		db.Close()
	}
	db, err := openEventDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxIdleConns(0)
	writer := eventWriter{db: db}
	for i := 0; i < 2; i++ {
		if err := writer.writeBatch([]downloadResult{{eventID: "once", channel: "gateway", siteID: 1, assetID: 1}}); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM analytics.download_sessions").Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
}
