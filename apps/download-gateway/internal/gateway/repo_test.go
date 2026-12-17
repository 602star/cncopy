package gateway

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// seedControlDB 建一个 throwaway 控制库并写入种子数据,返回文件路径。
func seedControlDB(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "control.db")

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open seed db: %v", err)
	}
	defer db.Close()

	_, err = db.Exec(`
CREATE TABLE sites (
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, domain TEXT NOT NULL,
  download_domain TEXT, status TEXT NOT NULL
);
CREATE TABLE site_hosts (
  id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL, hostname TEXT NOT NULL,
  host_type TEXT NOT NULL, enabled INTEGER NOT NULL
);
CREATE TABLE releases (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, tag TEXT NOT NULL, draft INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ACTIVE');
CREATE TABLE release_assets (withdrawn INTEGER NOT NULL DEFAULT 0,
  id INTEGER PRIMARY KEY, release_id INTEGER NOT NULL, project_id INTEGER NOT NULL,
  github_asset_id INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
  content_type TEXT, digest TEXT, browser_download_url TEXT NOT NULL
);
CREATE TABLE download_tickets (
  id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL, code_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  consumed_at INTEGER, max_requests INTEGER NOT NULL, status TEXT NOT NULL
);
`)
	if err != nil {
		t.Fatalf("create schema: %v", err)
	}

	expires := time.Now().Add(5 * time.Minute).Unix()
	// 逐条执行,避免多语句 Exec 的位置参数绑定歧义。
	execs := []string{
		`INSERT INTO sites (id, project_id, domain, download_domain, status) VALUES (1, 100, 'demo.example.cn', 'dl.demo.example.cn', 'ACTIVE')`,
		`INSERT INTO site_hosts (site_id, hostname, host_type, enabled) VALUES (1, 'dl.demo.example.cn', 'DOWNLOAD', 1)`,
		`INSERT INTO releases (id, project_id, tag, draft, status) VALUES (10, 100, 'v1.0.0', 0, 'ACTIVE')`,
		`INSERT INTO release_assets (id, release_id, project_id, github_asset_id, name, size, content_type, digest, browser_download_url) VALUES (1, 10, 100, 2001, 'app.zip', 12345, 'application/zip', 'sha256:abc', 'https://github.com/o/r/releases/download/v1/app.zip')`,
	}
	for _, s := range execs {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("seed %q: %v", s, err)
		}
	}
	if _, err := db.Exec(
		`INSERT INTO download_tickets (id, token_hash, code_id, site_id, asset_id, expires_at, consumed_at, max_requests, status) VALUES (1, 'deadbeef', 1, 1, 1, ?, NULL, 16, 'ACTIVE')`,
		expires); err != nil {
		t.Fatalf("seed ticket: %v", err)
	}

	return path
}

func TestOpenRepoSQLiteReadOnly(t *testing.T) {
	path := seedControlDB(t)
	repo, err := OpenRepo(context.Background(), "file:"+path)
	if err != nil {
		t.Fatalf("OpenRepo: %v", err)
	}
	defer repo.Close()

	tk, err := repo.FindTicketByTokenHash(context.Background(), "deadbeef")
	if err != nil {
		t.Fatalf("FindTicketByTokenHash: %v", err)
	}
	if tk.AssetID != 1 || tk.SiteID != 1 || tk.Status != "ACTIVE" || tk.MaxRequests != 16 {
		t.Errorf("unexpected ticket: %+v", tk)
	}
	if tk.ConsumedAt != nil {
		t.Errorf("ConsumedAt = %v, want nil", tk.ConsumedAt)
	}
	wantExp := time.Now().Add(5 * time.Minute)
	if diff := tk.ExpiresAt.Sub(wantExp); diff > 2*time.Second || diff < -2*time.Second {
		t.Errorf("ExpiresAt = %v, want ~%v", tk.ExpiresAt, wantExp)
	}

	a, err := repo.FindAssetByID(context.Background(), 1)
	if err != nil {
		t.Fatalf("FindAssetByID: %v", err)
	}
	if a.Name != "app.zip" || a.Size != 12345 || a.BrowserDownloadURL == "" {
		t.Errorf("unexpected asset: %+v", a)
	}
	if a.Digest == nil || *a.Digest != "sha256:abc" {
		t.Errorf("Digest = %v, want sha256:abc", a.Digest)
	}

	s, err := repo.FindSiteByID(context.Background(), 1)
	if err != nil {
		t.Fatalf("FindSiteByID: %v", err)
	}
	if s.Domain != "demo.example.cn" || s.Status != "ACTIVE" {
		t.Errorf("unexpected site: %+v", s)
	}

	hosts, err := repo.FindDownloadHostsBySiteID(context.Background(), 1)
	if err != nil {
		t.Fatalf("FindDownloadHostsBySiteID: %v", err)
	}
	if len(hosts) != 1 || hosts[0].Hostname != "dl.demo.example.cn" {
		t.Errorf("hosts = %+v, want [dl.demo.example.cn]", hosts)
	}

	if _, err := repo.FindTicketByTokenHash(context.Background(), "nope"); err != ErrNotFound {
		t.Errorf("FindTicketByTokenHash(nope) err = %v, want ErrNotFound", err)
	}
}

func TestOpenRepoRejectsPostgres(t *testing.T) {
	// V1 只支持 SQLite:postgres:// 前缀应在建立连接前即被拒绝。
	_, err := OpenRepo(context.Background(), "postgres://cncopy:cncopy@127.0.0.1:5432/cncopy")
	if err == nil {
		t.Fatalf("OpenRepo(postgres) err = nil, want rejection")
	}
	if !strings.Contains(err.Error(), "SQLite only") {
		t.Errorf("OpenRepo(postgres) error = %q, want SQLite-only rejection", err)
	}
}

func TestSQLitePath(t *testing.T) {
	cases := map[string]string{
		"file:./data/cncopy.db": "./data/cncopy.db",
		"./data/cncopy.db":      "./data/cncopy.db",
		":memory:":              ":memory:",
		"":                      "",
	}
	for in, want := range cases {
		got, err := sqlitePath(in)
		if err != nil {
			t.Errorf("sqlitePath(%q) unexpected error: %v", in, err)
			continue
		}
		if got != want {
			t.Errorf("sqlitePath(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSQLitePathRejectsUNC(t *testing.T) {
	// 默认拒绝 UNC / 网络共享路径。
	for _, in := range []string{`\\server\share\cncopy.db`, `//server/share/cncopy.db`, `file://server/share/cncopy.db`} {
		if _, err := sqlitePath(in); err == nil {
			t.Errorf("sqlitePath(%q) err = nil, want UNC rejection", in)
		}
	}
	// ALLOW_REMOTE_SQLITE=1 显式放行。
	t.Setenv("ALLOW_REMOTE_SQLITE", "1")
	if _, err := sqlitePath(`\\server\share\cncopy.db`); err != nil {
		t.Errorf("sqlitePath(UNC with ALLOW_REMOTE_SQLITE=1) err = %v, want nil", err)
	}
}

func TestOpenCacheStoreCreatesSchema(t *testing.T) {
	dir := t.TempDir()
	cs, err := OpenCacheStore(context.Background(), filepath.Join(dir, "cache.db"))
	if err != nil {
		t.Fatalf("OpenCacheStore: %v", err)
	}
	defer cs.Close()

	var n int
	if err := cs.db.QueryRow(`SELECT COUNT(*) FROM cache_objects`).Scan(&n); err != nil {
		t.Fatalf("cache_objects not queryable: %v", err)
	}
}

func TestOpenRealControlDBReadOnly(t *testing.T) {
	// 本地真实控制库只读打开冒烟:仅当 ../../data/cncopy.db 存在时运行。
	if _, err := os.Stat("../../data/cncopy.db"); err != nil {
		t.Skip("real control DB not present; skipping")
	}
	repo, err := OpenRepo(context.Background(), "file:../../data/cncopy.db")
	if err != nil {
		t.Fatalf("OpenRepo(real db): %v", err)
	}
	defer repo.Close()
	s, err := repo.FindSiteByID(context.Background(), 1)
	if err != nil {
		t.Fatalf("FindSiteByID(1): %v", err)
	}
	if s == nil || s.Domain == "" {
		t.Fatalf("unexpected site: %+v", s)
	}
}

func TestWithdrawnAssetNotServed(t *testing.T) {
	path := seedControlDB(t)
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("UPDATE release_assets SET withdrawn=1 WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	repo, err := OpenRepo(context.Background(), "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	if _, err := repo.FindAssetByID(context.Background(), 1); err != ErrNotFound {
		t.Fatalf("withdrawn asset: %v", err)
	}
}
