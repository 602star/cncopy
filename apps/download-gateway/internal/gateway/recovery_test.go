package gateway

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"testing"
)

func TestProxyRetryLastRequest(t *testing.T) {
	path := seedDownloadDB(t)
	first, _ := downloadServer(t, path)
	next, _ := downloadServer(t, path)
	for _, s := range []*server{first, next} {
		s.cfg.RetryProxies = []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}
		s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) { return fakeOriginResponse(200, originBody), nil })}
	}
	exec := func(query string) {
		t.Helper()
		if _, err := first.ticketDB.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE TABLE download_request_charges(request_hash TEXT PRIMARY KEY,ticket_id INTEGER,expires_at INTEGER)")
	exec("UPDATE download_tickets SET max_requests=1 WHERE id=1")
	req := func(s *server, method, peer, id, part string, want int) {
		t.Helper()
		r := newDownloadReq(method, "/d/"+testToken, "dl.demo.example.cn")
		r.RemoteAddr = peer + ":12345"
		r.Header.Set("X-Cncopy-Download-Id", id)
		r.Header.Set("Range", part)
		rec := doDownload(t, s, r)
		if rec.Code != want {
			t.Fatalf("want %d got %d %s", want, rec.Code, rec.Body.String())
		}
	}
	const peer = "127.0.0.1"
	const id = "abcdef0123456789abcdef0123456789"
	req(first, "HEAD", peer, id, "", 200)
	req(first, "GET", peer, id, "", 200)
	req(next, "GET", peer, id, "", 200)
	req(next, "GET", peer, id, "bytes=0-3", 403)
	req(next, "GET", peer, "bbcdef0123456789abcdef0123456789", "", 403)
	req(next, "GET", "192.0.2.1", id, "", 403)
	exec("UPDATE download_tickets SET status='REVOKED'")
	req(next, "GET", peer, id, "", 403)
	exec("UPDATE download_tickets SET status='ACTIVE'")
	exec("UPDATE download_request_charges SET expires_at=0")
	req(next, "GET", peer, id, "", 403)
	exec("UPDATE download_tickets SET max_requests=2,consumed_at=NULL WHERE id=1")
	results := make(chan error, 2)
	for _, s := range []*server{first, next} {
		go func(s *server) { results <- s.consumeRequest(context.Background(), &Ticket{ID: 1}, "same") }(s)
	}
	for i := 0; i < 2; i++ {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	var left int
	if err := first.ticketDB.QueryRow("SELECT max_requests FROM download_tickets WHERE id=1").Scan(&left); err != nil || left != 1 {
		t.Fatalf("left %d err %v", left, err)
	}
}

func TestCacheTracksAssetChanges(t *testing.T) {
	path := seedDownloadDB(t)
	s, _ := downloadServer(t, path)
	db, err := openSQLiteEventDB("file:" + path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s.controlDB = db
	body := originBody
	calls := 0
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) { calls++; return fakeOriginResponse(200, body), nil })}
	check := func(want int) {
		t.Helper()
		rec := doDownload(t, s, newDownloadReq("GET", "/d/"+testToken, "dl.demo.example.cn"))
		if rec.Code != 200 || rec.Body.String() != body || calls != want {
			t.Fatalf("status %d body %q origins %d want %d", rec.Code, rec.Body.String(), calls, want)
		}
	}
	check(1)
	check(1)
	body = "HELLO origin bytes"
	if _, err := db.Exec("UPDATE release_assets SET digest=? WHERE id=1", sha256Hex(body)); err != nil {
		t.Fatal(err)
	}
	check(2)
	check(2)
	if _, err := db.Exec("UPDATE release_assets SET browser_download_url=browser_download_url||'?v=2',digest=NULL WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	check(3)
	check(3)
	obj, err := s.cache.Get(t.Context(), testCacheKey(t, s))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(obj.Path, 2); err != nil {
		t.Fatal(err)
	}
	check(4)
}

func TestRetryProxyConfig(t *testing.T) {
	env := validEnv()
	env["GATEWAY_RETRY_PROXY_CIDRS"] = "127.0.0.1, ::1/128"
	cfg, err := LoadConfig(envMap(env))
	if err != nil || len(cfg.RetryProxies) != 2 {
		t.Fatalf("proxy config: %v", err)
	}
	env["GATEWAY_RETRY_PROXY_CIDRS"] = "bad"
	if _, err := LoadConfig(envMap(env)); err == nil {
		t.Fatal("invalid proxy accepted")
	}
}

type streamingResponse struct{ *httptest.ResponseRecorder }

func (w streamingResponse) ReadFrom(r io.Reader) (int64, error) {
	return io.Copy(w.ResponseRecorder, r)
}

func TestBandwidthCounterDuringTransfer(t *testing.T) {
	m := &metrics{}
	w := streamingResponse{httptest.NewRecorder()}
	h := loggingMiddleware(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		if _, err := out.Write([]byte("start")); err != nil {
			t.Fatal(err)
		}
		if m.clientBytes.Load() != 5 {
			t.Fatal("live writes missing")
		}
		n, err := out.(io.ReaderFrom).ReadFrom(strings.NewReader(strings.Repeat("x", 2<<20)))
		if err != nil || n != 2<<20 || m.clientBytes.Load() != n+5 {
			t.Fatalf("live transfer: %d %v", n, err)
		}
	}), m, mustNewClientIPResolver("auto", nil, ""))
	h.ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if m.clientBytes.Load() != int64(w.Body.Len()) {
		t.Fatal("double counting")
	}
}
