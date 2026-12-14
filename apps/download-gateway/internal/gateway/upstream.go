package gateway

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"time"
)

const maxRedirects = 5

// validateUpstreamURL 校验上游 URL(§22.8/§14.2):必须 https 且 host 在可信白名单内。
func (s *server) validateUpstreamURL(u *url.URL) error {
	if u.Scheme != "https" {
		return fmt.Errorf("upstream scheme must be https, got %q", u.Scheme)
	}
	if !isHostAllowed(u.Hostname(), s.cfg.TrustedGitHubHosts) {
		return fmt.Errorf("upstream host %q not in trusted allowlist", u.Hostname())
	}
	return nil
}

func isHostAllowed(host string, allowlist []string) bool {
	host = lowerTrim(host)
	for _, a := range allowlist {
		if lowerTrim(a) == host {
			return true
		}
	}
	return false
}

// isPublicIP 拒绝回环/私网/链路本地/组播/未指定/CGNAT/0.0.0.0/8 等地址(SSRF 防护)。
func isPublicIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.To4() != nil {
		ip = ip.To4()
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return false
	}
	if v4 := ip.To4(); v4 != nil {
		if v4[0] == 0 { // 0.0.0.0/8
			return false
		}
		if v4[0] == 100 && v4[1] >= 64 && v4[1] <= 127 { // 100.64.0.0/10 CGNAT
			return false
		}
		if v4[0] == 198 && (v4[1] == 18 || v4[1] == 19) { // 198.18.0.0/15
			return false
		}
	}
	return true
}

// newOriginClient 构建带 SSRF 防护(拨号前解析并校验 IP,直接拨号已校验 IP 防止 DNS Rebinding)的上游 HTTP 客户端。
func newOriginClient() *http.Client {
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			if len(ips) == 0 {
				return nil, fmt.Errorf("no IP addresses found for host %s", host)
			}
			for _, ia := range ips {
				if !isPublicIP(ia.IP) {
					return nil, fmt.Errorf("refusing to dial non-public IP %s for host %s", ia.IP, host)
				}
			}
			var lastErr error
			for _, ia := range ips {
				conn, derr := dialer.DialContext(ctx, network, net.JoinHostPort(ia.IP.String(), port))
				if derr == nil {
					return conn, nil
				}
				lastErr = derr
			}
			return nil, lastErr
		},
		TLSClientConfig:       &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       90 * time.Second,
	}
	return &http.Client{
		Transport: transport,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse // 手动处理重定向以逐跳校验 host
		},
	}
}

// originClient 返回上游客户端(可注入,测试用)。
func (s *server) originClient() *http.Client {
	if s.httpClient != nil {
		return s.httpClient
	}
	return newOriginClient()
}

// fetchUpstream 拉取上游响应,手动跟随重定向(≤maxRedirects,逐跳校验 host)。
// rangeHeader 非空时透传 Range(用于 passthrough_no_cache)。
func (s *server) fetchUpstream(ctx context.Context, upstreamURL, rangeHeader string) (*http.Response, error) {
	current := upstreamURL
	for redirects := 0; ; redirects++ {
		u, err := url.Parse(current)
		if err != nil {
			return nil, fmt.Errorf("parse upstream url: %w", err)
		}
		if err := s.validateUpstreamURL(u); err != nil {
			return nil, err
		}

		requestCtx, cancel := context.WithCancel(ctx)
		req, err := http.NewRequestWithContext(requestCtx, http.MethodGet, current, nil)
		if err != nil {
			cancel()
			return nil, err
		}
		req.Header.Set("User-Agent", "cncopy-download-gateway/1.0")
		if rangeHeader != "" {
			req.Header.Set("Range", rangeHeader)
		}

		resp, err := s.originClient().Do(req)
		if err != nil {
			cancel()
			return nil, err
		}
		if isRedirectStatus(resp.StatusCode) {
			cancel()
			loc := resp.Header.Get("Location")
			resp.Body.Close()
			if loc == "" {
				return nil, errors.New("redirect without Location header")
			}
			if redirects >= maxRedirects {
				return nil, errors.New("too many redirects")
			}
			next, err := u.Parse(loc)
			if err != nil {
				return nil, fmt.Errorf("parse redirect location: %w", err)
			}
			current = next.String()
			continue
		}
		timeout := s.cfg.OriginIdleTimeout
		if timeout <= 0 {
			timeout = 45 * time.Second
		}
		resp.Body = &originBodyReader{ReadCloser: resp.Body, cancel: cancel, timeout: timeout, metrics: s.metrics}
		return resp, nil
	}
}

// fetchWithRetry 对网络错误与 5xx 重试(指数退避 + 抖动);404/410/403/429 不重试,交调用方处理。
func (s *server) fetchWithRetry(ctx context.Context, upstreamURL, rangeHeader string) (*http.Response, error) {
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			backoff := time.Duration(1<<uint(attempt-1)) * 500 * time.Millisecond
			backoff += time.Duration(rand.Int64N(200_000_000)) // 0-200ms 抖动
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}

		resp, err := s.fetchUpstream(ctx, upstreamURL, rangeHeader)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode >= 500 {
			resp.Body.Close()
			lastErr = fmt.Errorf("upstream 5xx: %d", resp.StatusCode)
			continue
		}
		return resp, nil
	}
	return nil, lastErr
}

func isRedirectStatus(code int) bool {
	switch code {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther,
		http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
		return true
	}
	return false
}

// 只在读取上游响应体时计时，慢客户端或磁盘写入不会触发上游超时。
type originBodyReader struct {
	io.ReadCloser
	cancel  context.CancelFunc
	timeout time.Duration
	metrics *metrics
}

func (b *originBodyReader) Read(p []byte) (int, error) {
	timer := time.AfterFunc(b.timeout, b.cancel)
	n, err := b.ReadCloser.Read(p)
	if !timer.Stop() {
		if b.metrics != nil {
			b.metrics.originTimeouts.Add(1)
		}
		return n, context.DeadlineExceeded
	}
	return n, err
}
func (b *originBodyReader) Close() error {
	b.cancel()
	return b.ReadCloser.Close()
}
