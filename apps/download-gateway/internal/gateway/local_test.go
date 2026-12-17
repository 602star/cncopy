package gateway

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func strPtr(s string) *string { return &s }

func TestLocalRelativePath(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"local://7/abc.zip", "7/abc.zip"},
		{"local://123/deadbeef1234567890abcdef.exe", "123/deadbeef1234567890abcdef.exe"},
		{"https://github.com/x.zip", ""},
		{"local://", ""},
		{"local:///abc", ""},
		{"local://abc", ""},
		{"local://0/abc", ""},  // projectId=0 非法
		{"local://-1/abc", ""}, // 负数非法
		{"local://7x/abc", ""}, // 非数字
		{"local://7/", ""},     // 空文件名
		{"local://7/a/b", ""},  // 文件名含斜杠
		{"local://7/..", ""},   // 穿越
		{"local://7/..\\..\\x", ""},
	}
	for _, c := range cases {
		if got := localRelativePath(c.in); got != c.want {
			t.Errorf("localRelativePath(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestPathWithinRoot(t *testing.T) {
	root := filepath.Clean("/tmp/uploads")
	cases := []struct {
		abs  string
		want bool
	}{
		{"/tmp/uploads/7/a.zip", true},
		{"/tmp/uploads/a.zip", true},
		{"/tmp/uploads", false},               // root 自身
		{"/tmp/other/a.zip", false},           // 越界
		{"/tmp/uploads/../etc/passwd", false}, // 穿越
	}
	for _, c := range cases {
		if got := pathWithinRoot(root, c.abs); got != c.want {
			t.Errorf("pathWithinRoot(%q, %q) = %v, want %v", root, c.abs, got, c.want)
		}
	}
}

func TestServeLocalServesFile(t *testing.T) {
	dir := t.TempDir()
	assetDir := filepath.Join(dir, "7")
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		t.Fatal(err)
	}
	body := []byte("hello local file")
	if err := os.WriteFile(filepath.Join(assetDir, "abc.zip"), body, 0o644); err != nil {
		t.Fatal(err)
	}

	s := &server{cfg: &Config{UploadRoot: dir}, metrics: &metrics{}}
	rd := &resolvedDownload{
		asset: &Asset{
			Name:               "app.zip",
			ContentType:        strPtr("application/zip"),
			Digest:             strPtr("abc"),
			BrowserDownloadURL: "local://7/abc.zip",
		},
	}

	req := httptest.NewRequest(http.MethodGet, "/d/ticket", nil)
	rec := httptest.NewRecorder()
	s.serveLocal(rec, req, rd)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if got := rec.Body.String(); got != string(body) {
		t.Errorf("body = %q, want %q", got, string(body))
	}
	if got := rec.Header().Get("X-Cache"); got != "LOCAL" {
		t.Errorf("X-Cache = %q, want LOCAL", got)
	}
	if got := rec.Header().Get("Content-Disposition"); got == "" {
		t.Errorf("Content-Disposition empty")
	}
	if got := rec.Header().Get("Content-Type"); got != "application/zip" {
		t.Errorf("Content-Type = %q, want application/zip", got)
	}
	if s.metrics.localHitsTotal.Load() != 1 {
		t.Errorf("localHitsTotal = %d, want 1", s.metrics.localHitsTotal.Load())
	}
}

func TestServeLocalRange(t *testing.T) {
	dir := t.TempDir()
	assetDir := filepath.Join(dir, "7")
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		t.Fatal(err)
	}
	body := []byte("0123456789")
	if err := os.WriteFile(filepath.Join(assetDir, "abc.bin"), body, 0o644); err != nil {
		t.Fatal(err)
	}

	s := &server{cfg: &Config{UploadRoot: dir}, metrics: &metrics{}}
	rd := &resolvedDownload{
		asset: &Asset{
			Name:               "app.bin",
			ContentType:        strPtr("application/octet-stream"),
			BrowserDownloadURL: "local://7/abc.bin",
		},
	}

	req := httptest.NewRequest(http.MethodGet, "/d/ticket", nil)
	req.Header.Set("Range", "bytes=2-5")
	rec := httptest.NewRecorder()
	s.serveLocal(rec, req, rd)

	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, want 206", rec.Code)
	}
	if got := rec.Body.String(); got != "2345" {
		t.Errorf("range body = %q, want 2345", got)
	}
	if got := rec.Header().Get("Content-Range"); got != "bytes 2-5/10" {
		t.Errorf("Content-Range = %q, want bytes 2-5/10", got)
	}
}

func TestServeLocalRejectsTraversalAndMissing(t *testing.T) {
	dir := t.TempDir()
	s := &server{cfg: &Config{UploadRoot: dir}, metrics: &metrics{}}

	// 穿越：local://7/../etc/passwd → parse 失败 → 410
	rdTraversal := &resolvedDownload{
		asset: &Asset{Name: "x", BrowserDownloadURL: "local://7/../etc/passwd"},
	}
	rec := httptest.NewRecorder()
	s.serveLocal(rec, httptest.NewRequest(http.MethodGet, "/d/ticket", nil), rdTraversal)
	if rec.Code != http.StatusGone {
		t.Errorf("traversal status = %d, want 410", rec.Code)
	}

	// 文件缺失 → 410
	rdMissing := &resolvedDownload{
		asset: &Asset{Name: "x", BrowserDownloadURL: "local://7/nope.zip"},
	}
	rec2 := httptest.NewRecorder()
	s.serveLocal(rec2, httptest.NewRequest(http.MethodGet, "/d/ticket", nil), rdMissing)
	if rec2.Code != http.StatusGone {
		t.Errorf("missing status = %d, want 410", rec2.Code)
	}
}

func TestFindAssetByIDManualNullGithubAssetID(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "control.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`
CREATE TABLE releases (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, tag TEXT NOT NULL, draft INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ACTIVE');
CREATE TABLE release_assets (withdrawn INTEGER NOT NULL DEFAULT 0,
  id INTEGER PRIMARY KEY, release_id INTEGER NOT NULL, project_id INTEGER NOT NULL,
  github_asset_id INTEGER, name TEXT NOT NULL, size INTEGER NOT NULL,
  content_type TEXT, digest TEXT, browser_download_url TEXT NOT NULL
);
INSERT INTO releases (id, project_id, tag, draft, status) VALUES (10, 100, 'v1.0.0', 0, 'ACTIVE');
INSERT INTO release_assets (id, release_id, project_id, github_asset_id, name, size, content_type, digest, browser_download_url)
VALUES (2, 10, 100, NULL, 'manual.zip', 5, 'application/zip', 'abc', 'local://100/manual.zip');
`)
	if err != nil {
		t.Fatal(err)
	}
	db.Close()

	repo, err := OpenRepo(context.Background(), "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()

	a, err := repo.FindAssetByID(context.Background(), 2)
	if err != nil {
		t.Fatalf("FindAssetByID(2): %v", err)
	}
	if a.GithubAssetID != 0 {
		t.Errorf("GithubAssetID = %d, want 0 for manual asset", a.GithubAssetID)
	}
	if a.BrowserDownloadURL != "local://100/manual.zip" {
		t.Errorf("BrowserDownloadURL = %q", a.BrowserDownloadURL)
	}
}

// seedManualDB 建控制库并写入一个手动资产(local://)+ 有效 ticket(id=1)。
func seedManualDB(t *testing.T) string {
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
CREATE TABLE release_assets (withdrawn INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, release_id INTEGER NOT NULL, project_id INTEGER NOT NULL, github_asset_id INTEGER, name TEXT NOT NULL, size INTEGER NOT NULL, content_type TEXT, digest TEXT, browser_download_url TEXT NOT NULL);
CREATE TABLE download_tickets (id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL, code_id INTEGER NOT NULL, site_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER, max_requests INTEGER NOT NULL, status TEXT NOT NULL);
`)
	if err != nil {
		t.Fatalf("create schema: %v", err)
	}

	expires := time.Now().Add(5 * time.Minute).Unix()
	validHash := hashTicketToken(testSecret, testToken)
	execs := []string{
		`INSERT INTO sites (id, project_id, domain, download_domain, status) VALUES (1, 100, 'demo.example.cn', 'dl.demo.example.cn', 'ACTIVE')`,
		`INSERT INTO site_hosts (site_id, hostname, host_type, enabled) VALUES (1, 'dl.demo.example.cn', 'DOWNLOAD', 1)`,
		`INSERT INTO releases (id, project_id, tag, draft, status) VALUES (10, 100, 'v1.0.0', 0, 'ACTIVE')`,
		`INSERT INTO release_assets (id, release_id, project_id, github_asset_id, name, size, content_type, digest, browser_download_url) VALUES (1, 10, 100, NULL, 'manual.zip', 17, 'application/zip', 'sha256:x', 'local://100/manual.zip')`,
	}
	for _, s := range execs {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("seed %q: %v", s, err)
		}
	}
	if _, err := db.Exec(
		`INSERT INTO download_tickets (id, token_hash, code_id, site_id, asset_id, expires_at, consumed_at, max_requests, status) VALUES (1, ?, 1, 1, 1, ?, NULL, 16, 'ACTIVE')`,
		validHash, expires); err != nil {
		t.Fatalf("seed ticket: %v", err)
	}
	return path
}

// TestDownloadManualLocalAsset 端到端：有效 ticket → 手动资产(local://) → 网关直接读本地文件。
func TestDownloadManualLocalAsset(t *testing.T) {
	dir := t.TempDir()
	uploadRoot := filepath.Join(dir, "uploads")
	assetDir := filepath.Join(uploadRoot, "100")
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		t.Fatal(err)
	}
	const body = "manual-local-body"
	if err := os.WriteFile(filepath.Join(assetDir, "manual.zip"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

	s, _ := downloadServer(t, seedManualDB(t))
	s.cfg.UploadRoot = uploadRoot

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != body {
		t.Errorf("body = %q, want %q", rec.Body.String(), body)
	}
	if got := rec.Header().Get("X-Cache"); got != "LOCAL" {
		t.Errorf("X-Cache = %q, want LOCAL", got)
	}
	if got := rec.Header().Get("Content-Disposition"); got == "" {
		t.Errorf("Content-Disposition not set")
	}
	if s.metrics.localHitsTotal.Load() != 1 {
		t.Errorf("localHitsTotal = %d, want 1", s.metrics.localHitsTotal.Load())
	}
}

func TestTruncatedUploadNotServedOrCharged(t *testing.T) {
	s, _ := downloadServer(t, seedManualDB(t))
	s.cfg.UploadRoot = t.TempDir()
	dir := filepath.Join(s.cfg.UploadRoot, "100")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "manual.zip"), []byte("short"), 0600); err != nil {
		t.Fatal(err)
	}
	got := resumeRequest(t, s, "bytes=1-", "")
	if got.Code != 502 {
		t.Fatal(got)
	}
	var left int
	if err := s.ticketDB.QueryRow("select max_requests from download_tickets where id=1").Scan(&left); err != nil || left != 16 {
		t.Fatal(left, err)
	}
}
