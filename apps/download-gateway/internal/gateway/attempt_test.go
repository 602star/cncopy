package gateway

import (
	"database/sql"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func TestDownloadAttemptLifecycleAndRange(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "attempt.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec(`CREATE TABLE download_attempts(id TEXT PRIMARY KEY,ticket_id INTEGER,state TEXT,is_range INTEGER,bytes_sent INTEGER,outcome TEXT,started_at INTEGER,updated_at INTEGER,charge_hash TEXT,refunded INTEGER)`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`INSERT INTO download_attempts(id,ticket_id,state,charge_hash,refunded) VALUES
        ('crashed',42,'preparing','test',0),('other',42,'transferring','unrelated',0)`); err != nil {
		t.Fatal(err)
	}
	s := &server{controlDB: db}
	r := httptest.NewRequest("GET", "/d/token", nil)
	r.Header.Set("Range", "bytes=10-")
	a := s.beginAttempt(r, 42, "test")
	a.setHeader(206)
	a.finish(20, "success", false)
	select {
	case <-a.done:
	case <-time.After(2 * time.Second):
		t.Fatal("attempt did not finish")
	}
	var state, outcome string
	var isRange, bytes int
	err = db.QueryRow(`SELECT state,outcome,is_range,bytes_sent FROM download_attempts WHERE id=?`, a.id).Scan(&state, &outcome, &isRange, &bytes)
	if err != nil {
		t.Fatal(err)
	}
	if state != "ended" || outcome != "success" || isRange != 1 || bytes != 20 {
		t.Fatalf("unexpected result %s %s %d %d", state, outcome, isRange, bytes)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM download_attempts WHERE
        (id='crashed' AND state='failed' AND outcome='GATEWAY_INTERRUPTED' AND refunded=0)
        OR (id='other' AND state='transferring')`).Scan(&count); err != nil || count != 2 {
		t.Fatal(count, err)
	}
	if a := s.beginAttempt(httptest.NewRequest("HEAD", "/d/token", nil), 42, "test"); a != nil {
		t.Fatal("HEAD must not create a download attempt")
	}
	// 占用唯一写连接超过旧的 250ms 截止时间，最终状态仍必须写入。
	db.SetMaxOpenConns(1)
	held, err := db.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	b := s.beginAttempt(r, 42, "test")
	b.finish(0, "UPSTREAM_ERROR", true)
	time.Sleep(600 * time.Millisecond)
	held.Close()
	s.attempts.Wait()
	<-b.done
	if err := db.QueryRow(`SELECT state FROM download_attempts WHERE id=?`, b.id).Scan(&state); err != nil || state != "failed" {
		t.Fatalf("failed state missing: %s %v", state, err)
	}
}
