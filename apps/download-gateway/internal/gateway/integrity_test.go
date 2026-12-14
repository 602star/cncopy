package gateway

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func resumeRequest(t *testing.T, s *server, part, tag string) *httptest.ResponseRecorder {
	t.Helper()
	req := newDownloadReq("GET", "/d/"+testToken, "dl.demo.example.cn")
	if part != "" {
		req.Header.Set("Range", part)
	}
	if tag != "" {
		req.Header.Set("If-Range", tag)
	}
	return doDownload(t, s, req)
}

func TestResumeVersionAcrossCacheStates(t *testing.T) {
	for _, test := range []struct {
		tag    string
		status int
		body   string
	}{
		{`"` + sha256Hex(originBody) + `"`, 206, originBody[3:6]},
		{`"old"`, 200, originBody},
		{`W/"old"`, 200, originBody},
		{"Sun, 06 Nov 1994 08:49:37 GMT", 200, originBody},
	} {
		s, _ := downloadServer(t, seedDownloadDB(t))
		calls := 0
		s.httpClient = &http.Client{Transport: roundTripperFunc(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.Header.Get("Range") != "" {
				t.Fatal("conditional range forwarded without validation")
			}
			return fakeOriginResponse(200, originBody), nil
		})}
		head := doDownload(t, s, newDownloadReq("HEAD", "/d/"+testToken, "dl.demo.example.cn"))
		if head.Header().Get("ETag") != `"`+sha256Hex(originBody)+`"` {
			t.Fatal("unexpected HEAD validator")
		}
		for _, mode := range []string{"MISS", "HIT"} {
			rec := resumeRequest(t, s, "bytes=3-5", test.tag)
			if rec.Code != test.status || rec.Body.String() != test.body || rec.Header().Get("X-Cache") != mode ||
				rec.Header().Get("ETag") != head.Header().Get("ETag") {
				t.Fatalf("%s %s: %d %v %q", mode, test.tag, rec.Code, rec.Header(), rec.Body.String())
			}
		}
		if calls != 1 {
			t.Fatalf("origin calls %d", calls)
		}
	}
}

func TestInvalidUpstreamRange(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
		return fakeOriginResponseHeaders(206, "wrong", map[string]string{"Content-Range": "bytes 1-5/18"}), nil
	})}
	if rec := resumeRequest(t, s, "bytes=0-4", ""); rec.Code != 502 || rec.Body.String() == "wrong" {
		t.Fatal(rec)
	}
	for _, part := range []string{"bytes=-5", "bytes=13-", "bytes=13-30"} {
		if n, ok := rangeLength(part, "bytes 13-17/18", 18); !ok || n != 5 {
			t.Fatal(part)
		}
	}
	if _, ok := rangeLength("bytes=0-4", "bytes 0-4/99", 18); ok {
		t.Fatal("wrong total")
	}
}

func TestStrictIntegrityBeforeAnyBytes(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.cfg.StrictIntegrity = true
	body := strings.Repeat("x", len(originBody))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
		return fakeOriginResponse(200, body), nil
	})}
	rec := resumeRequest(t, s, "bytes=1-3", "")
	if rec.Code != 502 || strings.Contains(rec.Body.String(), "xxx") {
		t.Fatal(rec)
	}
	if _, err := s.cache.Get(t.Context(), testCacheKey(t, s)); err != ErrNotFound {
		t.Fatal(err)
	}
	body = originBody
	rec = resumeRequest(t, s, "bytes=1-3", "")
	if rec.Code != 206 || rec.Body.String() != body[1:4] {
		t.Fatal(rec)
	}
	obj, err := s.cache.Get(t.Context(), testCacheKey(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(obj.Path, []byte(strings.Repeat("x", len(body))), 0600); err != nil {
		t.Fatal(err)
	}
	if rec = resumeRequest(t, s, "", ""); rec.Body.String() != originBody || rec.Header().Get("X-Cache") != "MISS" {
		t.Fatal(rec)
	}
	if _, err := s.ticketDB.Exec("UPDATE release_assets SET digest=NULL"); err != nil {
		t.Fatal(err)
	}
	if rec = resumeRequest(t, s, "", ""); rec.Code != 503 {
		t.Fatal(rec)
	}
}

func TestStrictLocal(t *testing.T) {
	s, _ := downloadServer(t, seedManualDB(t))
	s.cfg.StrictIntegrity = true
	s.cfg.UploadRoot = t.TempDir()
	dir := filepath.Join(s.cfg.UploadRoot, "100")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ticketDB.Exec("UPDATE release_assets SET digest=?,size=?", sha256Hex(originBody), len(originBody)); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{strings.Repeat("x", len(originBody)), originBody} {
		if err := os.WriteFile(filepath.Join(dir, "manual.zip"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
		rec := resumeRequest(t, s, "", "")
		if body == originBody && rec.Body.String() != body || body != originBody && rec.Code != 502 {
			t.Fatal(rec)
		}
	}
}

func TestCachePressure(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.disk.usage = func(string) (float64, uint64, uint64) { return 0.77, 770, 1000 }
	r := s.reserveCache(18)
	if r == nil {
		t.Fatal("expected room for one")
	}
	defer r.release()
	a, err := s.repo.FindAssetByID(context.Background(), 1)
	if err != nil {
		t.Fatal(err)
	}
	if started, err := s.prewarmOne(t.Context(), a); started || err != nil {
		t.Fatal("prewarm ignored reservation")
	}
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) { return fakeOriginResponse(200, originBody), nil })}
	rec := resumeRequest(t, s, "", "")
	if rec.Code != 200 || rec.Header().Get("X-Cache") != "BYPASS" || rec.Body.String() != originBody {
		t.Fatal(rec)
	}
	s.cfg.StrictIntegrity = true
	rec = resumeRequest(t, s, "", "")
	if rec.Code != 503 || rec.Header().Get("Retry-After") == "" {
		t.Fatal(rec)
	}
	r.release()
	rec = resumeRequest(t, s, "", "")
	if rec.Code != 200 || s.disk.pending != 0 || s.metrics.cachePressure.Load() != 3 {
		t.Fatal(rec)
	}
}

func TestChunkedOverLimitAbortsStream(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.policy.MaxObjectSize = 100000
	if _, err := s.ticketDB.Exec("UPDATE release_assets SET size=0,digest=NULL"); err != nil {
		t.Fatal(err)
	}
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
		resp := fakeOriginResponse(200, strings.Repeat("x", 100001))
		resp.ContentLength = -1
		return resp, nil
	})}
	ts := httptest.NewServer(newHandler(s))
	defer ts.Close()
	req, _ := http.NewRequest("GET", ts.URL+"/d/"+testToken, nil)
	req.Host = "dl.demo.example.cn"
	resp, err := http.DefaultClient.Do(req)
	if err == nil {
		defer resp.Body.Close()
		n, err := io.Copy(io.Discard, resp.Body)
		if err == nil || n >= 100000 {
			t.Fatalf("oversized response completed: %d %v", n, err)
		}
	}
	ts.Close()
	if s.metrics.digestErrors.Load() != 1 || s.disk.pending != 0 || s.metrics.partialCount.Load() != 0 {
		t.Fatal("stream not aborted cleanly")
	}
}

func TestEarlyReleasePreservesNextFlight(t *testing.T) {
	f := newFetchCoordinator()
	old, _ := f.acquire("key")
	f.release(old)
	next, owner := f.acquire("key")
	if !owner {
		t.Fatal("new owner blocked")
	}
	f.release(old)
	if e, owner := f.acquire("key"); owner || e != next {
		t.Fatal("new flight lost")
	}
	f.release(next)
}

func TestStrictConfiguration(t *testing.T) {
	env := validEnv()
	env["GATEWAY_STRICT_INTEGRITY"] = "true"
	cfg, err := LoadConfig(envMap(env))
	if err != nil || !cfg.StrictIntegrity {
		t.Fatalf("strict setting: %v", err)
	}
	env["GATEWAY_STRICT_INTEGRITY"] = "tru"
	if _, err := LoadConfig(envMap(env)); err == nil {
		t.Fatal("invalid setting disabled verification silently")
	}
}
