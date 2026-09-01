package gateway

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// failingRepo 用于 readyz 降级测试:Ping 失败。
type failingRepo struct{}

func (failingRepo) FindTicketByTokenHash(context.Context, string) (*Ticket, error) {
	return nil, ErrNotFound
}
func (failingRepo) FindAssetByID(context.Context, int64) (*Asset, error) { return nil, ErrNotFound }
func (failingRepo) FindSiteByID(context.Context, int64) (*Site, error)  { return nil, ErrNotFound }
func (failingRepo) FindDownloadHostsBySiteID(context.Context, int64) ([]DownloadHost, error) {
	return nil, ErrNotFound
}
func (failingRepo) Ping(context.Context) error { return errors.New("db down") }
func (failingRepo) Close() error               { return nil }

func TestMetricsEndpoint(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	rec := httptest.NewRecorder()
	newHandler(s).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	body := rec.Body.String()
	for _, name := range []string{
		"active_downloads", "active_origin_fetches", "cache_hit_total", "cache_miss_total",
		"cache_hit_bytes", "origin_bytes", "client_bytes", "upstream_errors",
		"digest_errors", "partial_count", "cache_disk_ratio", "singleflight_waiters",
		"download_throttled_total",
	} {
		if !strings.Contains(body, name) {
			t.Errorf("metrics body missing %q", name)
		}
	}
}

func TestReadyzDegraded(t *testing.T) {
	dir := t.TempDir()
	cache, err := OpenCacheStore(context.Background(), filepath.Join(dir, "cache.db"))
	if err != nil {
		t.Fatalf("OpenCacheStore: %v", err)
	}
	t.Cleanup(func() { cache.Close() })

	s := &server{
		cfg:     &Config{CacheRoot: dir, CacheMetaDB: filepath.Join(dir, "cache.db")},
		repo:    failingRepo{},
		cache:   cache,
		policy:  defaultCachePolicy(),
		metrics: &metrics{},
	}
	rec := httptest.NewRecorder()
	newHandler(s).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("readyz status = %d, want 503; body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "control_db") {
		t.Errorf("body should mention control_db: %s", rec.Body.String())
	}
}

func TestHealthCacheRefreshes(t *testing.T) {
	dir := t.TempDir()
	cache, err := OpenCacheStore(context.Background(), filepath.Join(dir, "cache.db"))
	if err != nil {
		t.Fatalf("OpenCacheStore: %v", err)
	}
	t.Cleanup(func() { cache.Close() })

	s := &server{
		cfg:     &Config{CacheRoot: dir, CacheMetaDB: filepath.Join(dir, "cache.db")},
		repo:    failingRepo{},
		cache:   cache,
		policy:  defaultCachePolicy(),
		metrics: &metrics{},
	}
	hc := newHealthCache(s)
	defer hc.stop()
	s.healthCache = hc

	// 首次 get 应该有数据(构造时已 refresh)
	hs := hc.get()
	if hs.Checks == nil {
		t.Fatal("healthCache.get() should return non-nil checks")
	}
	if hs.OK {
		// failingRepo 应该导致 OK=false
		t.Error("healthCache should report degraded with failingRepo")
	}
	if hs.Checks["control_db"] == "" {
		t.Error("healthCache should include control_db check")
	}
	if hs.Checks["cache_root"] != "ok" {
		t.Errorf("cache_root should be ok, got %q", hs.Checks["cache_root"])
	}

	// 通过 readyHandler 读缓存
	rec := httptest.NewRecorder()
	newHandler(s).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("readyz status = %d, want 503; body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "control_db") {
		t.Errorf("body should mention control_db: %s", rec.Body.String())
	}
}

func TestHealthCacheConcurrentRead(t *testing.T) {
	dir := t.TempDir()
	cache, err := OpenCacheStore(context.Background(), filepath.Join(dir, "cache.db"))
	if err != nil {
		t.Fatalf("OpenCacheStore: %v", err)
	}
	t.Cleanup(func() { cache.Close() })

	s := &server{
		cfg:     &Config{CacheRoot: dir, CacheMetaDB: filepath.Join(dir, "cache.db")},
		repo:    failingRepo{},
		cache:   cache,
		policy:  defaultCachePolicy(),
		metrics: &metrics{},
	}
	hc := newHealthCache(s)
	defer hc.stop()
	s.healthCache = hc

	// 并发读取不应 panic 或返回 nil
	done := make(chan struct{})
	for i := 0; i < 10; i++ {
		go func() {
			for j := 0; j < 100; j++ {
				hs := hc.get()
				if hs == nil || hs.Checks == nil {
					t.Error("healthCache.get() returned nil in concurrent read")
					return
				}
			}
			done <- struct{}{}
		}()
	}
	for i := 0; i < 10; i++ {
		<-done
	}
}

func TestMaintenanceDeleteExpired(t *testing.T) {
	s := commitTestServer(t)

	filePath := filepath.Join(t.TempDir(), "obj.bin")
	if err := os.WriteFile(filePath, []byte("x"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	past := time.Now().Add(-time.Hour)
	if err := s.cache.MarkReady(context.Background(), "asset:9", filePath, 1, nil, past, past); err != nil {
		t.Fatalf("MarkReady: %v", err)
	}

	if err := s.runMaintenance(context.Background()); err != nil {
		t.Fatalf("runMaintenance: %v", err)
	}
	if _, err := s.cache.Get(context.Background(), "asset:9"); err != ErrNotFound {
		t.Errorf("expired object should be invalidated; err = %v", err)
	}
	if fileExists(filePath) {
		t.Errorf("expired object file should be removed")
	}
}

func TestMaintenanceReconcileMissing(t *testing.T) {
	s := commitTestServer(t)

	missingPath := filepath.Join(t.TempDir(), "missing.bin")
	now := time.Now()
	if err := s.cache.MarkReady(context.Background(), "asset:9", missingPath, 1, nil, now.Add(time.Hour), now); err != nil {
		t.Fatalf("MarkReady: %v", err)
	}

	if err := s.runMaintenance(context.Background()); err != nil {
		t.Fatalf("runMaintenance: %v", err)
	}
	if _, err := s.cache.Get(context.Background(), "asset:9"); err != ErrNotFound {
		t.Errorf("metadata READY but file missing should be invalidated; err = %v", err)
	}
}

func TestMaintenanceOrphanPartial(t *testing.T) {
	s := commitTestServer(t)

	partialDir := filepath.Join(s.cfg.CacheRoot, "partial")
	if err := os.MkdirAll(partialDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	p := filepath.Join(partialDir, "orphan.part")
	if err := os.WriteFile(p, []byte("partial"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	old := time.Now().Add(-3 * time.Hour) // 超过默认 partial_max_age(2h)
	if err := os.Chtimes(p, old, old); err != nil {
		t.Fatalf("chtimes: %v", err)
	}

	if err := s.runMaintenance(context.Background()); err != nil {
		t.Fatalf("runMaintenance: %v", err)
	}
	if fileExists(p) {
		t.Errorf("orphan partial should be removed")
	}
}
