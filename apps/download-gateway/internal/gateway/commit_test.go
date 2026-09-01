package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVerifyDigest(t *testing.T) {
	sum := sha256.Sum256([]byte("hello world"))
	hexSum := hex.EncodeToString(sum[:])

	valid := []string{"sha256:" + hexSum, hexSum, "sha256=" + hexSum, "SHA256:" + strings.ToUpper(hexSum)}
	for _, want := range valid {
		w := want
		if err := verifyDigest(&w, hexSum); err != nil {
			t.Errorf("verifyDigest(%q, %q) = %v, want nil", want, hexSum, err)
		}
	}

	// 空 digest 不校验
	empty := ""
	if err := verifyDigest(&empty, hexSum); err != nil {
		t.Errorf("verifyDigest(empty) = %v, want nil", err)
	}
	if err := verifyDigest(nil, hexSum); err != nil {
		t.Errorf("verifyDigest(nil) = %v, want nil", err)
	}
	onlyPrefix := "sha256:"
	if err := verifyDigest(&onlyPrefix, hexSum); err != nil {
		t.Errorf("verifyDigest(only prefix) = %v, want nil", err)
	}

	// 不匹配
	bad := "sha256:" + strings.Repeat("0", 64)
	if err := verifyDigest(&bad, hexSum); err == nil {
		t.Errorf("verifyDigest(mismatch) = nil, want error")
	}
}

func commitTestServer(t *testing.T) *server {
	t.Helper()
	dir := t.TempDir()
	cache, err := OpenCacheStore(context.Background(), filepath.Join(dir, "cache.db"))
	if err != nil {
		t.Fatalf("OpenCacheStore: %v", err)
	}
	t.Cleanup(func() { cache.Close() })
	return &server{
		cfg:    &Config{CacheRoot: dir, CacheMetaDB: filepath.Join(dir, "cache.db")},
		cache:  cache,
		policy: defaultCachePolicy(),
	}
}

func writePartial(t *testing.T, s *server, cacheKey, content string) string {
	t.Helper()
	partialPath := cachePartialPath(s.cfg.CacheRoot, cacheKey)
	if err := os.MkdirAll(filepath.Dir(partialPath), 0o755); err != nil {
		t.Fatalf("mkdir partial: %v", err)
	}
	if err := os.WriteFile(partialPath, []byte(content), 0o644); err != nil {
		t.Fatalf("write partial: %v", err)
	}
	return partialPath
}

func TestCommitSuccess(t *testing.T) {
	s := commitTestServer(t)
	content := "commit content"
	digest := "sha256:" + sha256Hex(content)
	rd := &resolvedDownload{
		asset:    &Asset{ID: 1, Size: int64(len(content)), Digest: &digest},
		cacheKey: "asset:1",
	}
	partialPath := writePartial(t, s, "asset:1", content)

	if err := s.commitFetch(context.Background(), rd, partialPath, int64(len(content)), sha256Hex(content)); err != nil {
		t.Fatalf("commitFetch: %v", err)
	}

	obj, err := s.cache.Get(context.Background(), "asset:1")
	if err != nil {
		t.Fatalf("cache.Get: %v", err)
	}
	if obj.Status != "READY" {
		t.Errorf("status = %q, want READY", obj.Status)
	}
	if !fileExists(obj.Path) {
		t.Errorf("object file missing: %s", obj.Path)
	}
	if fileExists(partialPath) {
		t.Errorf("partial should have been renamed away: %s", partialPath)
	}
	if obj.ExpiresAt.IsZero() {
		t.Errorf("expires_at not set")
	}
}

func TestCommitSizeMismatch(t *testing.T) {
	s := commitTestServer(t)
	content := "commit content"
	digest := "sha256:" + sha256Hex(content)
	rd := &resolvedDownload{
		asset:    &Asset{ID: 1, Size: int64(len(content)) + 5, Digest: &digest},
		cacheKey: "asset:1",
	}
	partialPath := writePartial(t, s, "asset:1", content)

	if err := s.commitFetch(context.Background(), rd, partialPath, int64(len(content)), sha256Hex(content)); err == nil {
		t.Fatalf("commitFetch = nil, want size mismatch error")
	}
	if _, err := s.cache.Get(context.Background(), "asset:1"); err != ErrNotFound {
		t.Errorf("cache must not be READY after size mismatch; err = %v", err)
	}
}

func TestCommitDigestMismatch(t *testing.T) {
	s := commitTestServer(t)
	content := "commit content"
	digest := "sha256:" + sha256Hex("different content")
	rd := &resolvedDownload{
		asset:    &Asset{ID: 1, Size: int64(len(content)), Digest: &digest},
		cacheKey: "asset:1",
	}
	partialPath := writePartial(t, s, "asset:1", content)

	if err := s.commitFetch(context.Background(), rd, partialPath, int64(len(content)), sha256Hex(content)); err == nil {
		t.Fatalf("commitFetch = nil, want digest mismatch error")
	}
	if _, err := s.cache.Get(context.Background(), "asset:1"); err != ErrNotFound {
		t.Errorf("cache must not be READY after digest mismatch; err = %v", err)
	}
}
