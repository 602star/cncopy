package gateway

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientIPResolver_CloudflareAndReverseProxy(t *testing.T) {
	autoRes, err := newClientIPResolver("auto", nil, "")
	if err != nil {
		t.Fatalf("newClientIPResolver(auto): %v", err)
	}
	proxyRes, err := newClientIPResolver("proxy", []string{"198.51.100.10", "100.64.0.0/10"}, "")
	if err != nil {
		t.Fatalf("newClientIPResolver(proxy): %v", err)
	}
	customHdrRes, err := newClientIPResolver("auto", nil, "X-Edge-Client-IP")
	if err != nil {
		t.Fatalf("newClientIPResolver(custom): %v", err)
	}
	offRes, err := newClientIPResolver("off", nil, "")
	if err != nil {
		t.Fatalf("newClientIPResolver(off): %v", err)
	}

	cases := []struct {
		name       string
		res        *clientIPResolver
		remoteAddr string
		headers    map[string]string
		want       string
	}{
		{
			name:       "direct behind cloudflare IPv4 uses CF-Connecting-IP",
			res:        autoRes,
			remoteAddr: "173.245.48.10:44321",
			headers: map[string]string{
				"CF-Connecting-IP": "203.0.113.5",
				"X-Forwarded-For":  "9.9.9.9, 203.0.113.5",
			},
			want: "203.0.113.5",
		},
		{
			name:       "direct behind cloudflare IPv6 uses CF-Connecting-IP",
			res:        autoRes,
			remoteAddr: "[2606:4700::1]:44321",
			headers: map[string]string{
				"CF-Connecting-IP": "2001:0DB8::1",
			},
			want: "2001:db8::1",
		},
		{
			name:       "cloudflare + nginx prefers CF-Connecting-IP over X-Real-IP(CF edge)",
			res:        autoRes,
			remoteAddr: "10.0.0.2:50000",
			headers: map[string]string{
				"CF-Connecting-IP": "203.0.113.5",
				"X-Forwarded-For":  "9.9.9.9, 203.0.113.5, 173.245.48.10",
				"X-Real-IP":        "173.245.48.10",
			},
			want: "203.0.113.5",
		},
		{
			name:       "cloudflare + nginx without CF-Connecting-IP walks XFF right-to-left",
			res:        autoRes,
			remoteAddr: "10.0.0.2:50000",
			headers: map[string]string{
				"X-Forwarded-For": "9.9.9.9, 203.0.113.8, 173.245.48.10, 10.0.0.2",
			},
			want: "203.0.113.8",
		},
		{
			name:       "True-Client-IP supported in auto mode",
			res:        autoRes,
			remoteAddr: "127.0.0.1:1234",
			headers: map[string]string{
				"True-Client-IP": "198.51.100.77",
			},
			want: "198.51.100.77",
		},
		{
			name:       "non-CF nginx in auto mode ignores spoofed CF-Connecting-IP",
			res:        autoRes,
			remoteAddr: "127.0.0.1:1234",
			headers: map[string]string{
				"CF-Connecting-IP": "1.1.1.1",
				"True-Client-IP":   "1.1.1.2",
				"X-Forwarded-For":  "9.9.9.9, 203.0.113.55",
			},
			want: "203.0.113.55",
		},
		{
			name:       "untrusted public client cannot spoof CF-Connecting-IP or XFF",
			res:        autoRes,
			remoteAddr: "203.0.113.9:5555",
			headers: map[string]string{
				"CF-Connecting-IP": "1.1.1.1",
				"X-Forwarded-For":  "1.1.1.1",
				"X-Real-IP":        "1.1.1.1",
			},
			want: "203.0.113.9",
		},
		{
			name:       "proxy mode ignores spoofed CF-Connecting-IP and skips custom trusted CIDRs",
			res:        proxyRes,
			remoteAddr: "198.51.100.10:4444",
			headers: map[string]string{
				"CF-Connecting-IP": "8.8.8.8",
				"True-Client-IP":   "8.8.4.4",
				"X-Forwarded-For":  "9.9.9.9, 203.0.113.12, 100.64.1.5, 198.51.100.10",
			},
			want: "203.0.113.12",
		},
		{
			name:       "proxy mode does not trust cloudflare public IP as peer",
			res:        proxyRes,
			remoteAddr: "173.245.48.10:44321",
			headers: map[string]string{
				"CF-Connecting-IP": "203.0.113.5",
				"X-Forwarded-For":  "203.0.113.5",
			},
			want: "173.245.48.10",
		},
		{
			name:       "custom REAL_IP_HEADER takes highest priority",
			res:        customHdrRes,
			remoteAddr: "127.0.0.1:9999",
			headers: map[string]string{
				"X-Edge-Client-IP": "198.51.100.88",
				"CF-Connecting-IP": "203.0.113.5",
			},
			want: "198.51.100.88",
		},
		{
			name:       "off mode ignores all proxy headers even from loopback",
			res:        offRes,
			remoteAddr: "127.0.0.1:9999",
			headers: map[string]string{
				"CF-Connecting-IP": "203.0.113.5",
				"X-Forwarded-For":  "203.0.113.5",
				"X-Real-IP":        "203.0.113.5",
			},
			want: "127.0.0.1",
		},
		{
			name:       "normalizes IPv4-mapped IPv6 and skips invalid XFF segments",
			res:        autoRes,
			remoteAddr: "[::ffff:127.0.0.1]:9999",
			headers: map[string]string{
				"X-Forwarded-For": "not-an-ip, ::ffff:203.0.113.42, 10.0.0.1",
			},
			want: "203.0.113.42",
		},
		{
			name:       "all-private XFF falls back to leftmost valid IP",
			res:        autoRes,
			remoteAddr: "127.0.0.1:9999",
			headers: map[string]string{
				"X-Forwarded-For": "192.168.1.25, 10.0.0.1",
			},
			want: "192.168.1.25",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/d/x", nil)
			r.RemoteAddr = c.remoteAddr
			for k, v := range c.headers {
				r.Header.Set(k, v)
			}
			if got := c.res.resolve(r); got != c.want {
				t.Fatalf("resolve() = %q, want %q", got, c.want)
			}
		})
	}
}

func TestLoadConfig_TrustProxyValidation(t *testing.T) {
	baseEnv := map[string]string{
		"GATEWAY_DATABASE_URL":  "file:./data/cncopy.db",
		"TICKET_SIGNING_SECRET": "test-secret",
	}
	getenv := func(extra map[string]string) func(string) string {
		return func(k string) string {
			if v, ok := extra[k]; ok {
				return v
			}
			return baseEnv[k]
		}
	}

	cfg, err := LoadConfig(getenv(map[string]string{
		"TRUST_PROXY_MODE":    "cloudflare",
		"TRUSTED_PROXY_CIDRS": "198.51.100.10, 100.64.0.0/10",
		"REAL_IP_HEADER":      "X-Custom-IP",
	}))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cfg.TrustProxyMode != "cloudflare" || len(cfg.TrustedProxyCIDRs) != 2 || cfg.RealIPHeader != "X-Custom-IP" {
		t.Fatalf("unexpected proxy config: mode=%q cidrs=%v header=%q", cfg.TrustProxyMode, cfg.TrustedProxyCIDRs, cfg.RealIPHeader)
	}

	if _, err := LoadConfig(getenv(map[string]string{"TRUST_PROXY_MODE": "bogus"})); err == nil {
		t.Fatal("expected error for invalid TRUST_PROXY_MODE")
	}
	if _, err := LoadConfig(getenv(map[string]string{"TRUSTED_PROXY_CIDRS": "not-a-cidr"})); err == nil {
		t.Fatal("expected error for invalid TRUSTED_PROXY_CIDRS")
	}
}
