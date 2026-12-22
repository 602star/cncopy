package gateway

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func testConfig() *Config {
	// 与 config 加载无关的健康骨架测试,用最小配置即可。
	return &Config{
		Port:                3458,
		DatabaseURL:         "file:./data/cncopy.db",
		TicketSigningSecret: "test-secret",
		CacheRoot:           "/tmp/release-gateway",
		CacheMetaDB:         "/tmp/release-gateway/cache.db",
		TrustedGitHubHosts:  []string{"github.com", "objects.githubusercontent.com"},
	}
}

func TestHealthz(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("APP_VERSION", "1.0.0")
	t.Setenv("CNCOPY_RELEASE_DIR", dir)
	if err := os.WriteFile(filepath.Join(dir, "meta.json"), []byte(`{"version":"1.1.0","commit":"updated"}`), 0600); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()
	newHandler(&server{cfg: testConfig()}).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("healthz status = %d, want %d", rec.Code, http.StatusOK)
	}

	var body map[string]string
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	if body["version"] != "1.1.0" || body["commit"] != "updated" {
		t.Errorf("healthz ignored runtime version: %v", body)
	}
	if body["status"] != "ok" {
		t.Fatalf("healthz status field = %q, want %q", body["status"], "ok")
	}
}

func TestReadyz(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	req := httptest.NewRequest(http.MethodGet, "/readyz", nil)
	rec := httptest.NewRecorder()
	newHandler(s).ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("readyz status = %d, want %d; body=%s", rec.Code, http.StatusOK, rec.Body.String())
	}
}

func TestRequestIDInjected(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()
	newHandler(&server{cfg: testConfig()}).ServeHTTP(rec, req)

	if rec.Header().Get("X-Request-Id") == "" {
		t.Fatalf("X-Request-Id header not set")
	}
}

func TestRequestIDEchoed(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	req.Header.Set("X-Request-Id", "abc-123")
	rec := httptest.NewRecorder()
	newHandler(&server{cfg: testConfig()}).ServeHTTP(rec, req)

	if got := rec.Header().Get("X-Request-Id"); got != "abc-123" {
		t.Fatalf("X-Request-Id = %q, want abc-123", got)
	}
}

func TestRedactPath(t *testing.T) {
	if got := redactPath("/d/s3cr3t-ticket"); got != "/d/[redacted]" {
		t.Errorf("redactPath(/d/...) = %q, want /d/[redacted]", got)
	}
	if got := redactPath("/healthz"); got != "/healthz" {
		t.Errorf("redactPath(/healthz) = %q, want /healthz", got)
	}
}
