package gateway

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestShouldContinueOnDisconnect(t *testing.T) {
	cases := []struct {
		policy     string
		size, down int64
		want       bool
	}{
		{"true", 100, 0, true},
		{"false", 100, 90, false},
		{"progress>=70%", 100, 70, true},
		{"progress>=70%", 100, 69, false},
		{"progress>=70%", 0, 0, false}, // 未知大小 → 保守取消
	}
	for _, c := range cases {
		if got := shouldContinueOnDisconnect(c.policy, c.size, c.down); got != c.want {
			t.Errorf("shouldContinueOnDisconnect(%q, %d, %d) = %v, want %v", c.policy, c.size, c.down, got, c.want)
		}
	}
}

func fakeOriginResponseHeaders(status int, body string, headers map[string]string) *http.Response {
	rec := httptest.NewRecorder()
	for k, v := range headers {
		rec.Header().Set(k, v)
	}
	rec.WriteHeader(status)
	_, _ = rec.WriteString(body)
	return rec.Result()
}

func TestPassthroughRange(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Range") != "bytes=0-4" {
			t.Errorf("upstream Range = %q, want bytes=0-4", req.Header.Get("Range"))
		}
		return fakeOriginResponseHeaders(http.StatusPartialContent, "hello", map[string]string{
			"Content-Range":  "bytes 0-4/18",
			"Content-Length": "5",
		}), nil
	})}

	req := newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn")
	req.Header.Set("Range", "bytes=0-4")
	rec := doDownload(t, s, req)

	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, want 206; body=%s", rec.Code, rec.Body.String())
	}
	if rec.Body.String() != "hello" {
		t.Errorf("body = %q, want %q", rec.Body.String(), "hello")
	}
	if rec.Header().Get("X-Cache") != "BYPASS" {
		t.Errorf("X-Cache = %q, want BYPASS", rec.Header().Get("X-Cache"))
	}
	if rec.Header().Get("Content-Range") != "bytes 0-4/18" {
		t.Errorf("Content-Range = %q", rec.Header().Get("Content-Range"))
	}

	// passthrough 不写缓存。
	if _, err := s.cache.Get(t.Context(), testCacheKey(t, s)); err != ErrNotFound {
		t.Errorf("cache should remain empty after passthrough; err = %v", err)
	}
}

func TestUpstreamNotFound(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		return fakeOriginResponse(http.StatusNotFound, "not found"), nil
	})}

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusGone {
		t.Fatalf("status = %d, want 410", rec.Code)
	}
}

func TestUpstreamRateLimited(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		return fakeOriginResponse(http.StatusTooManyRequests, "rate limited"), nil
	})}

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", rec.Code)
	}
}

func TestUpstreamRetrySuccess(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	var calls int32
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		if atomic.AddInt32(&calls, 1) <= 2 {
			return fakeOriginResponse(http.StatusInternalServerError, "boom"), nil
		}
		return fakeOriginResponse(http.StatusOK, originBody), nil
	})}

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (retry should succeed)", rec.Code)
	}
	if got := atomic.LoadInt32(&calls); got != 3 {
		t.Errorf("calls = %d, want 3", got)
	}
}

func TestUpstreamRetryExhausted(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))

	var calls int32
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		atomic.AddInt32(&calls, 1)
		return fakeOriginResponse(http.StatusInternalServerError, "boom"), nil
	})}

	rec := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", rec.Code)
	}
	if got := atomic.LoadInt32(&calls); got != 3 {
		t.Errorf("calls = %d, want 3", got)
	}
}
