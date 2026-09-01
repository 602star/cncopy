package gateway

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"sync/atomic"
	"testing"
	"time"
)

// TestValidateUpstreamURL 覆盖 §22.8/§14.2 的 SSRF/open-proxy 防护:必须 https 且 host 在白名单。
func TestValidateUpstreamURL(t *testing.T) {
	s := &server{cfg: &Config{TrustedGitHubHosts: []string{"github.com", "objects.githubusercontent.com"}}}
	cases := []struct {
		raw     string
		wantErr bool
	}{
		{"https://objects.githubusercontent.com/a", false},
		{"https://github.com/a", false},
		{"http://objects.githubusercontent.com/a", true}, // 非 https
		{"https://evil.example.com/a", true},             // host 不在白名单
		{"ftp://github.com/a", true},                     // 非 https
	}
	for _, c := range cases {
		u, err := url.Parse(c.raw)
		if err != nil {
			t.Fatalf("parse %q: %v", c.raw, err)
		}
		err = s.validateUpstreamURL(u)
		if (err != nil) != c.wantErr {
			t.Errorf("validateUpstreamURL(%q) err=%v, wantErr=%v", c.raw, err, c.wantErr)
		}
	}
}

// TestIsPublicIP 覆盖私网/回环/链路本地/CGNAT 阻断。
func TestIsPublicIP(t *testing.T) {
	cases := []struct {
		ip   string
		want bool
	}{
		{"127.0.0.1", false},           // 回环
		{"10.0.0.1", false},            // 私网
		{"172.16.0.1", false},          // 私网
		{"192.168.1.1", false},         // 私网
		{"169.254.1.1", false},         // 链路本地
		{"100.64.0.1", false},          // CGNAT
		{"0.0.0.0", false},             // 未指定
		{"8.8.8.8", true},              // 公网
		{"::1", false},                 // IPv6 回环
		{"fc00::1", false},             // ULA
		{"2606:4700:4700::1111", true}, // 公网 IPv6
	}
	for _, c := range cases {
		ip := net.ParseIP(c.ip)
		if ip == nil {
			t.Fatalf("parse ip %q", c.ip)
		}
		if got := isPublicIP(ip); got != c.want {
			t.Errorf("isPublicIP(%q) = %v, want %v", c.ip, got, c.want)
		}
	}
}

// TestFetchUpstreamRedirectBlocked 覆盖重定向到非白名单 host 的阻断(§22.8)。
func TestFetchUpstreamRedirectBlocked(t *testing.T) {
	s := &server{
		cfg: &Config{TrustedGitHubHosts: []string{"github.com", "objects.githubusercontent.com"}},
		httpClient: &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
			rec := httptest.NewRecorder()
			rec.Header().Set("Location", "https://evil.example.com/payload")
			rec.WriteHeader(http.StatusFound)
			return rec.Result(), nil
		})},
	}
	_, err := s.fetchUpstream(context.Background(), "https://objects.githubusercontent.com/foo", "")
	if err == nil {
		t.Fatal("expected error for redirect to non-allowlisted host")
	}
}

// TestWaiterTimeout 覆盖 §22.9:waiter 超时返回 503,且绝不创建第二个 owner fetch。
func TestWaiterTimeout(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.policy.SingleflightWaitTimeout = 50 * time.Millisecond

	var originCalls int32
	started := make(chan struct{})
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		if atomic.AddInt32(&originCalls, 1) == 1 {
			close(started)
		}
		time.Sleep(300 * time.Millisecond)
		return fakeOriginResponse(http.StatusOK, originBody), nil
	})}

	ts := httptest.NewServer(newHandler(s))
	defer ts.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		req, _ := http.NewRequest(http.MethodGet, ts.URL+"/d/"+testToken, nil)
		req.Host = "dl.demo.example.cn"
		resp, err := http.DefaultClient.Do(req)
		if err == nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
		}
	}()

	// 等待 owner 已进入回源并持有 singleflight 锁。
	<-started

	waiterReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/d/"+testToken, nil)
	waiterReq.Host = "dl.demo.example.cn"
	resp, err := http.DefaultClient.Do(waiterReq)
	if err != nil {
		t.Fatalf("waiter request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("waiter status = %d, want 503", resp.StatusCode)
	}
	if resp.Header.Get("Retry-After") == "" {
		t.Error("expected Retry-After header on waiter timeout")
	}

	<-done
	if got := atomic.LoadInt32(&originCalls); got != 1 {
		t.Errorf("originCalls = %d, want 1 (waiter must not create a second owner fetch)", got)
	}
}

// TestCacheRebuildAfterDelete 覆盖 §22.15 第 8 条:删除缓存对象后自动回源重建。
func TestCacheRebuildAfterDelete(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		return fakeOriginResponse(http.StatusOK, originBody), nil
	})}

	// 第一次:MISS → 回源 → 缓存 READY。
	rec1 := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec1.Code != http.StatusOK {
		t.Fatalf("first status = %d, want 200; body=%s", rec1.Code, rec1.Body.String())
	}
	if rec1.Header().Get("X-Cache") != "MISS" {
		t.Fatalf("first X-Cache = %q, want MISS", rec1.Header().Get("X-Cache"))
	}

	// 删除缓存对象文件。
	obj, err := s.cache.Get(context.Background(), cacheKeyForAsset(1))
	if err != nil || obj == nil {
		t.Fatalf("expected READY cache object, err=%v obj=%v", err, obj)
	}
	if err := os.Remove(obj.Path); err != nil {
		t.Fatalf("remove cache object: %v", err)
	}

	// 第二次:文件缺失 → invalidate → MISS → 重新回源重建。
	rec2 := doDownload(t, s, newDownloadReq(http.MethodGet, "/d/"+testToken, "dl.demo.example.cn"))
	if rec2.Code != http.StatusOK {
		t.Fatalf("second status = %d, want 200; body=%s", rec2.Code, rec2.Body.String())
	}
	if rec2.Body.String() != originBody {
		t.Errorf("second body = %q, want %q", rec2.Body.String(), originBody)
	}
	if rec2.Header().Get("X-Cache") != "MISS" {
		t.Errorf("second X-Cache = %q, want MISS", rec2.Header().Get("X-Cache"))
	}
}
