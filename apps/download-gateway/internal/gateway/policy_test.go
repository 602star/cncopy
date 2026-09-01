package gateway

import (
	"testing"
	"time"
)

func TestTTLForSize(t *testing.T) {
	p := defaultCachePolicy()
	cases := []struct {
		size int64
		want time.Duration
	}{
		{5 << 20, 7 * 24 * time.Hour},           // 5MB → ≤10MB
		{10 << 20, 7 * 24 * time.Hour},          // 10MB 边界
		{20 << 20, 3 * 24 * time.Hour},          // 20MB → ≤50MB
		{50 << 20, 3 * 24 * time.Hour},          // 50MB 边界
		{100 << 20, 24 * time.Hour},             // 100MB → ≤200MB
		{200 << 20, 24 * time.Hour},             // 200MB 边界
		{500 << 20, 3 * time.Hour},              // >200MB → unlimited 档
		{5 * 1024 * 1024 * 1024, 3 * time.Hour}, // 5GB
	}
	for _, c := range cases {
		if got := p.ttlForSize(c.size); got != c.want {
			t.Errorf("ttlForSize(%d) = %v, want %v", c.size, got, c.want)
		}
	}
}

func TestContinueOnDisconnect(t *testing.T) {
	p := defaultCachePolicy()
	cases := []struct {
		size int64
		want string
	}{
		{5 << 20, "true"},
		{30 << 20, "progress>=70%"},
		{150 << 20, "false"},
		{300 << 20, "false"},
	}
	for _, c := range cases {
		if got := p.continueOnDisconnect(c.size); got != c.want {
			t.Errorf("continueOnDisconnect(%d) = %q, want %q", c.size, got, c.want)
		}
	}
}
