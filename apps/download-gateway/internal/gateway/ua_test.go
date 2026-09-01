package gateway

import "testing"

func TestClassifyUserAgent(t *testing.T) {
	cases := []struct {
		ua   string
		want string
	}{
		{"", "other"},
		{"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120", "desktop"},
		{"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "desktop"},
		{"Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/121", "desktop"},
		{"Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Mobile Safari/537.36", "mobile"},
		{"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "mobile"},
		{"Mozilla/5.0 (iPad; CPU OS 17_0)", "mobile"},
		{"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "bot"},
		{"Mozilla/5.0 (compatible; Baiduspider/2.0)", "bot"},
		{"curl/8.0.0", "bot"},
		{"python-requests/2.31.0", "bot"},
		{"Wget/1.21", "bot"},
	}
	for _, c := range cases {
		if got := classifyUserAgent(c.ua); got != c.want {
			t.Errorf("classifyUserAgent(%q) = %q, want %q", c.ua, got, c.want)
		}
	}
}
