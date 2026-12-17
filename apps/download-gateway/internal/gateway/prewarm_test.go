package gateway

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestPrewarmCandidates(t *testing.T) {
	path := seedDownloadDB(t)
	s, _ := downloadServer(t, path)
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s.controlDB = db
	_, err = db.Exec(`
 CREATE TABLE projects(id INTEGER PRIMARY KEY,status TEXT,github_visibility TEXT);
 INSERT INTO projects VALUES(100,'ACTIVE','PUBLIC');
 ALTER TABLE releases ADD COLUMN published_at INTEGER;
 ALTER TABLE releases ADD COLUMN source TEXT DEFAULT 'GITHUB';
 ALTER TABLE releases ADD COLUMN prerelease INTEGER DEFAULT 0;
 CREATE TABLE download_sessions(asset_id INTEGER,site_id INTEGER,ticket_id INTEGER,created_at INTEGER,outcome TEXT,range_count INTEGER,bytes_sent INTEGER);
 INSERT INTO download_sessions VALUES(1,1,1,unixepoch(),'success',0,100),(1,1,2,unixepoch(),'success',0,100),
 (1,1,2,unixepoch(),'success',0,100),(1,1,3,unixepoch(),'success',1,100),(1,1,4,unixepoch(),'CLIENT_ABORT',0,100);
 INSERT INTO releases(id, project_id,tag,published_at) VALUES(11,100,'v2',unixepoch());
 INSERT INTO release_assets SELECT 0,2,11,100,2002,name,size,content_type,digest,browser_download_url FROM release_assets WHERE id=1;`)
	if err != nil {
		t.Fatal(err)
	}
	check := func(expected ...int64) {
		t.Helper()
		ids, err := s.prewarmCandidates(context.Background(), time.Now())
		if err != nil || len(ids) != len(expected) {
			t.Fatalf("got %v want %v: %v", ids, expected, err)
		}
		for i, id := range ids {
			if id != expected[i] {
				t.Fatalf("got %v want %v", ids, expected)
			}
		}
	}
	check()
	if _, err = db.Exec("INSERT INTO download_sessions VALUES(1,1,3,unixepoch(),'success',0,100)"); err != nil {
		t.Fatal(err)
	}
	check(2, 1)
	s.healthCache = &healthCache{}
	s.healthCache.status.Store(&healthStatus{OK: true})
	if s.canPrewarm() {
		t.Fatal("should default to disabled")
	}
	s.cfg.PrewarmEnabled = true
	s.metrics.activeDownloads.Store(1)
	if s.canPrewarm() {
		t.Fatal("must yield to downloads")
	}
	s.metrics.activeDownloads.Store(0)
	if !s.canPrewarm() {
		t.Fatal("idle gateway should prewarm")
	}
	s.draining.Store(1)
	if s.canPrewarm() {
		t.Fatal("draining gateway should not prewarm")
	}
	if _, err = db.Exec("UPDATE releases SET draft=1 WHERE id=11"); err != nil {
		t.Fatal(err)
	}
	check(1)
	if _, err = db.Exec("UPDATE projects SET github_visibility='DISABLED'"); err != nil {
		t.Fatal(err)
	}
	check()
}

func TestPrewarmCommitAndHit(t *testing.T) {
	s, repo := downloadServer(t, seedDownloadDB(t))
	ctx := context.Background()
	a, err := repo.FindAssetByID(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	body := strings.Repeat("x", len(originBody))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		return fakeOriginResponse(http.StatusOK, body), nil
	})}
	entry, _ := s.flight.acquire(testCacheKey(t, s))
	if started, err := s.prewarmOne(ctx, a); started || err != nil {
		t.Fatalf("duplicate fetch: %v", err)
	}
	s.flight.release(entry)
	if started, err := s.prewarmOne(ctx, a); !started || err == nil {
		t.Fatal("bad digest accepted")
	}
	body = originBody
	if started, err := s.prewarmOne(ctx, a); !started || err != nil {
		t.Fatalf("prewarm failed: %v", err)
	}
	if started, err := s.prewarmOne(ctx, a); started || err != nil {
		t.Fatalf("already cached: %v", err)
	}
	ticket, err := repo.FindTicketByTokenHash(ctx, hashTicketToken(testSecret, testToken))
	if err != nil || ticket.MaxRequests != 16 || s.metrics.cacheHitTotal.Load() != 0 || s.metrics.clientBytes.Load() != 0 {
		t.Fatalf("unexpected side effects: %v", err)
	}
	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if calls != 2 || rec.Header().Get("X-Cache") != "HIT" || rec.Body.String() != originBody {
		t.Fatalf("calls=%d headers=%v", calls, rec.Header())
	}
	body = strings.Repeat("y", len(originBody))
	digest := sha256Hex(body)
	a.Digest = &digest
	if started, err := s.prewarmOne(ctx, a); !started || err != nil || calls != 3 {
		t.Fatalf("changed digest prewarm: %v", err)
	}
	obj, err := s.cache.Get(ctx, cacheKeyForAsset(a))
	if err != nil || !usableCache(obj, a) {
		t.Fatal("refreshed object not usable")
	}

}

func TestPrewarmFailureDoesNotFailForeground(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		return fakeOriginResponse(http.StatusOK, originBody), nil
	})}
	entry, _ := s.flight.acquire(testCacheKey(t, s))
	entry.prewarm = true
	result := make(chan string, 1)
	go func() {
		rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
		result <- rec.Body.String()
	}()
	deadline := time.Now().Add(3 * time.Second)
	for s.metrics.singleflightWaiters.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	waiting := s.metrics.singleflightWaiters.Load()
	s.flight.release(entry)
	if body := <-result; waiting == 0 || body != originBody {
		t.Fatalf("waiters=%d result=%s", waiting, body)
	}
}
