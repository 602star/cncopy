package gateway

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const (
	testSecret = "test-secret"
	testToken  = "the-token"
	originBody = "hello origin bytes"
)

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// seedDownloadDB 建控制库并写入:站点1(下载域 dl.demo.example.cn)、资产1(project 100)、
// 一个由 testSecret/testToken 签发的有效 ticket(id=1) 与一个过期 ticket(id=2)。
// 资产上游 URL 指向可信域名 objects.githubusercontent.com,便于 MISS 测试注入 fake client。
func seedDownloadDB(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "control.db")

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open seed db: %v", err)
	}
	defer db.Close()

	_, err = db.Exec(`
CREATE TABLE sites (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, domain TEXT NOT NULL, download_domain TEXT, status TEXT NOT NULL);
CREATE TABLE site_hosts (id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL, hostname TEXT NOT NULL, host_type TEXT NOT NULL, enabled INTEGER NOT NULL);
CREATE TABLE releases (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, tag TEXT NOT NULL, draft INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ACTIVE');
CREATE TABLE release_assets (withdrawn INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, release_id INTEGER NOT NULL, project_id INTEGER NOT NULL, github_asset_id INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, content_type TEXT, digest TEXT, browser_download_url TEXT NOT NULL);
CREATE TABLE download_tickets (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL, code_id INTEGER NOT NULL, site_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER, max_requests INTEGER NOT NULL, status TEXT NOT NULL);
`)
	if err != nil {
		t.Fatalf("create schema: %v", err)
	}

	expires := time.Now().Add(5 * time.Minute).Unix()
	expired := time.Now().Add(-time.Minute).Unix()
	validHash := hashTicketToken(testSecret, testToken)
	expiredHash := hashTicketToken(testSecret, "expired-token")

	execs := []string{
		`INSERT INTO sites (id, project_id, domain, download_domain, status) VALUES (1, 100, 'demo.example.cn', 'dl.demo.example.cn', 'ACTIVE')`,
		`INSERT INTO site_hosts (site_id, hostname, host_type, enabled) VALUES (1, 'dl.demo.example.cn', 'DOWNLOAD', 1)`,
		`INSERT INTO releases (id, project_id, tag, draft, status) VALUES (10, 100, 'v1.0.0', 0, 'ACTIVE')`,
	}
	for _, s := range execs {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("seed %q: %v", s, err)
		}
	}
	// 资产 size/digest 与 originBody 一致,使 MISS 回源提交(size+digest 校验)能通过。
	if _, err := db.Exec(
		`INSERT INTO release_assets (id, release_id, project_id, github_asset_id, name, size, content_type, digest, browser_download_url) VALUES (1, 10, 100, 2001, 'app.zip', ?, 'application/zip', ?, 'https://objects.githubusercontent.com/app.zip')`,
		int64(len(originBody)), "sha256:"+sha256Hex(originBody)); err != nil {
		t.Fatalf("seed asset: %v", err)
	}
	if _, err := db.Exec(
		`INSERT INTO download_tickets (id, token_hash, code_id, site_id, asset_id, expires_at, consumed_at, max_requests, status) VALUES (1, ?, 1, 1, 1, ?, NULL, 16, 'ACTIVE')`,
		validHash, expires); err != nil {
		t.Fatalf("seed ticket1: %v", err)
	}
	if _, err := db.Exec(
		`INSERT INTO download_tickets (id, token_hash, code_id, site_id, asset_id, expires_at, consumed_at, max_requests, status) VALUES (2, ?, 1, 1, 1, ?, NULL, 16, 'ACTIVE')`,
		expiredHash, expired); err != nil {
		t.Fatalf("seed ticket2: %v", err)
	}
	return path
}

func downloadServer(t *testing.T, path string) (*server, Repo) {
	t.Helper()
	repo, err := OpenRepo(context.Background(), "file:"+path)
	if err != nil {
		t.Fatalf("OpenRepo: %v", err)
	}
	t.Cleanup(func() { repo.Close() })

	dir := t.TempDir()
	cache, err := OpenCacheStore(context.Background(), filepath.Join(dir, "cache.db"))
	if err != nil {
		t.Fatalf("OpenCacheStore: %v", err)
	}
	t.Cleanup(func() { cache.Close() })

	cfg := &Config{
		Port:                8080,
		DatabaseURL:         "file:" + path,
		TicketSigningSecret: testSecret,
		CacheRoot:           dir,
		CacheMetaDB:         filepath.Join(dir, "cache.db"),
		TrustedGitHubHosts:  []string{"github.com", "objects.githubusercontent.com"},
	}
	ticketDB, err := openSQLiteEventDB("file:" + path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ticketDB.Close() })
	if _, err := ticketDB.Exec("CREATE TABLE IF NOT EXISTS download_request_charges(request_hash TEXT PRIMARY KEY,ticket_id INTEGER,expires_at INTEGER,pending INTEGER DEFAULT 0)"); err != nil {
		t.Fatal(err)
	}
	return &server{
		// 测试不依赖宿主盘水位。压力场景单独注入临界值。
		disk:     diskBudget{usage: func(string) (float64, uint64, uint64) { return .1, 1 << 30, 10 << 30 }},
		ticketDB: ticketDB,
		cfg:      cfg,
		repo:     repo,
		cache:    cache,
		policy:   defaultCachePolicy(),
		flight:   newFetchCoordinator(),
		metrics:  &metrics{},
	}, repo
}

func doDownload(t *testing.T, s *server, req *http.Request) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	newHandler(s).ServeHTTP(rec, req)
	return rec
}

func newDownloadReq(method, target, host string) *http.Request {
	req := httptest.NewRequest(method, target, nil)
	if host != "" {
		req.Host = host
	}
	return req
}

// roundTripperFunc 使 http.Client 可注入 fake 上游。
type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

// fakeOriginResponse 构造一个内存上游响应。
func fakeOriginResponse(status int, body string) *http.Response {
	rec := httptest.NewRecorder()
	rec.WriteHeader(status)
	_, _ = rec.WriteString(body)
	return rec.Result()
}

func TestDownloadHostMismatch(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "evil.example.com"))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403; body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "DOWNLOAD_HOST_MISMATCH") {
		t.Errorf("body = %s, want DOWNLOAD_HOST_MISMATCH", rec.Body.String())
	}
}

func TestDownloadTicketNotFound(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/unknown-token", "dl.demo.example.cn"))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
}

func TestDownloadExpired(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/expired-token", "dl.demo.example.cn"))
	if rec.Code != http.StatusGone {
		t.Fatalf("status = %d, want 410", rec.Code)
	}
}

func TestDownloadForbiddenQueryParam(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken+"?url=http://evil", "dl.demo.example.cn"))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "INVALID_QUERY") {
		t.Errorf("body = %s, want INVALID_QUERY", rec.Body.String())
	}
}

func TestDownloadMethodNotAllowed(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	rec := doDownload(t, s, newDownloadReq(http.MethodPost, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d, want 405", rec.Code)
	}
}

func TestDownloadHit(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	dir := t.TempDir()
	filePath := filepath.Join(dir, "app.zip")
	content := originBody
	if err := os.WriteFile(filePath, []byte(content), 0o644); err != nil {
		t.Fatalf("write cache file: %v", err)
	}
	now := time.Now()
	digest := sha256Hex(content)
	if err := s.cache.MarkReady(context.Background(), testCacheKey(t, s), filePath, int64(len(content)), &digest, now.Add(time.Hour), now); err != nil {
		t.Fatalf("MarkReady: %v", err)
	}

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != content {
		t.Errorf("body = %q, want %q", rec.Body.String(), content)
	}
	if rec.Header().Get("X-Cache") != "HIT" {
		t.Errorf("X-Cache = %q, want HIT", rec.Header().Get("X-Cache"))
	}
	if rec.Header().Get("Accept-Ranges") != "bytes" {
		t.Errorf("Accept-Ranges = %q, want bytes", rec.Header().Get("Accept-Ranges"))
	}
	if rec.Header().Get("Content-Disposition") == "" {
		t.Errorf("Content-Disposition not set")
	}
}

func TestDownloadHitRange(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	dir := t.TempDir()
	filePath := filepath.Join(dir, "app.zip")
	content := originBody
	if err := os.WriteFile(filePath, []byte(content), 0o644); err != nil {
		t.Fatalf("write cache file: %v", err)
	}
	now := time.Now()
	digest := sha256Hex(content)
	if err := s.cache.MarkReady(context.Background(), testCacheKey(t, s), filePath, int64(len(content)), &digest, now.Add(time.Hour), now); err != nil {
		t.Fatalf("MarkReady: %v", err)
	}

	req := newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn")
	req.Header.Set("Range", "bytes=2-5")
	rec := doDownload(t, s, req)

	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, want 206; body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != originBody[2:6] {
		t.Errorf("body = %q, want %q", rec.Body.String(), originBody[2:6])
	}
	if got := rec.Header().Get("Content-Range"); got != "bytes 2-5/18" {
		t.Errorf("Content-Range = %q, want bytes 2-5/18", got)
	}
}

func TestDownloadMiss(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	var originCalls int32
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		atomic.AddInt32(&originCalls, 1)
		return fakeOriginResponse(http.StatusOK, originBody), nil
	})}

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != originBody {
		t.Errorf("body = %q, want %q", rec.Body.String(), originBody)
	}
	if rec.Header().Get("X-Cache") != "MISS" {
		t.Errorf("X-Cache = %q, want MISS", rec.Header().Get("X-Cache"))
	}

	// 第二次请求命中缓存,不再回源。
	rec2 := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec2.Code != http.StatusOK || rec2.Body.String() != originBody {
		t.Fatalf("second status=%d body=%q", rec2.Code, rec2.Body.String())
	}
	if rec2.Header().Get("X-Cache") != "HIT" {
		t.Errorf("second X-Cache = %q, want HIT", rec2.Header().Get("X-Cache"))
	}
	if atomic.LoadInt32(&originCalls) != 1 {
		t.Errorf("originCalls = %d, want 1", atomic.LoadInt32(&originCalls))
	}
}

func TestDownloadSingleflight(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	var originCalls int32
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		atomic.AddInt32(&originCalls, 1)
		time.Sleep(80 * time.Millisecond)
		return fakeOriginResponse(http.StatusOK, originBody), nil
	})}

	const n = 20
	if _, err := s.ticketDB.Exec("UPDATE download_tickets SET max_requests=? WHERE id=1", n); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	var wg sync.WaitGroup
	statuses := make([]int, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			rec := httptest.NewRecorder()
			newHandler(s).ServeHTTP(rec, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
			statuses[i] = rec.Code
		}(i)
	}
	close(start)
	wg.Wait()

	if got := atomic.LoadInt32(&originCalls); got != 1 {
		t.Fatalf("originCalls = %d, want 1", got)
	}
	for i, code := range statuses {
		if code != http.StatusOK {
			t.Errorf("request %d status = %d, want 200", i, code)
		}
	}
}

func testCacheKey(t *testing.T, s *server) string {
	t.Helper()
	a, err := s.repo.FindAssetByID(t.Context(), 1)
	if err != nil {
		t.Fatal(err)
	}
	return cacheKeyForAsset(a)
}
