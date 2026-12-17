package gateway

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type stuckReader struct{ ctx context.Context }

func (r stuckReader) Read([]byte) (int, error) { <-r.ctx.Done(); return 0, r.ctx.Err() }
func (r stuckReader) Close() error             { return nil }

func TestStallRefundAndRetry(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	s.cfg.OriginIdleTimeout = 25 * time.Millisecond
	if _, err := s.ticketDB.Exec("UPDATE download_tickets SET max_requests=1 WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(r *http.Request) (*http.Response, error) {
		resp := fakeOriginResponse(200, originBody)
		resp.Body = stuckReader{r.Context()}
		return resp, nil
	})}
	got := resumeRequest(t, s, "", "")
	if got.Code != 502 || s.metrics.originTimeouts.Load() != 1 || s.metrics.partialCount.Load() != 0 || s.disk.pending != 0 || s.metrics.activeOriginFetches.Load() != 0 {
		t.Fatal("stalled fetch did not release resources", got)
	}
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) { return fakeOriginResponse(200, originBody), nil })}
	s.cfg.StrictIntegrity = true
	normalDisk := s.disk.usage
	s.disk.usage = func(string) (float64, uint64, uint64) { return .9, 900, 1000 }
	if got := resumeRequest(t, s, "", ""); got.Code != 503 {
		t.Fatal(got)
	}
	s.disk.usage = normalDisk
	if got := resumeRequest(t, s, "", ""); got.Code != 200 {
		t.Fatal(got)
	}
	if got := resumeRequest(t, s, "", ""); got.Code != 403 {
		t.Fatal(got)
	}
}

func TestOverlappingRetrySettlesOnce(t *testing.T) {
	for _, confirmed := range []bool{false, true} {
		s, _ := downloadServer(t, seedDownloadDB(t))
		for i := 0; i < 2; i++ {
			if err := s.consumeRequest(t.Context(), &Ticket{TokenHash: hashTicketToken(testSecret, testToken), ID: 1, ExpiresAt: time.Now().Add(time.Hour)}, "proxy"); err != nil {
				t.Fatal(err)
			}
		}
		for _, success := range []bool{confirmed, false, false} {
			if _, err := s.settleRequest(1, "proxy", success); err != nil {
				t.Fatal(err)
			}
		}
		want := 16
		if confirmed {
			want--
		}
		var left int
		if err := s.ticketDB.QueryRow("SELECT max_requests FROM download_tickets WHERE id=1").Scan(&left); err != nil || left != want {
			t.Fatalf("quota %d error %v", left, err)
		}
	}
}

type disconnectedWriter struct{ *httptest.ResponseRecorder }

func (w disconnectedWriter) Write([]byte) (int, error) { return 1, io.ErrClosedPipe }

func TestPartialRangeSettlement(t *testing.T) {
	for _, clientAbort := range []bool{true, false} {
		s, _ := downloadServer(t, seedDownloadDB(t))
		s.httpClient = &http.Client{Transport: roundTripperFunc(func(*http.Request) (*http.Response, error) {
			body := originBody[2:6]
			if !clientAbort {
				body = body[:1]
			}
			resp := fakeOriginResponse(206, body)
			resp.Header.Set("Content-Range", "bytes 2-5/18")
			resp.ContentLength = 4
			return resp, nil
		})}
		var dst http.ResponseWriter = httptest.NewRecorder()
		want := 16
		if clientAbort {
			dst = disconnectedWriter{httptest.NewRecorder()}
			want--
		}
		req := newDownloadReq("GET", "/d/"+testToken, "dl.demo.example.cn")
		req.Header.Set("Range", "bytes=2-5")
		req.SetPathValue("ticket", testToken)
		func() {
			defer func() {
				if err := recover(); err != http.ErrAbortHandler {
					t.Fatalf("expected interrupted transfer, got %v", err)
				}
			}()
			s.handleDownload(dst, req)
		}()
		var left int
		if err := s.ticketDB.QueryRow("SELECT max_requests FROM download_tickets WHERE id=1").Scan(&left); err != nil || left != want {
			t.Fatalf("client abort %t quota %d error %v", clientAbort, left, err)
		}
	}
}

func TestCancelBeforeFirstByteReleasesOrigin(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	s.cfg.OriginIdleTimeout = 2 * time.Second
	s.httpClient = &http.Client{Transport: roundTripperFunc(func(r *http.Request) (*http.Response, error) {
		resp := fakeOriginResponse(200, originBody)
		resp.Body = stuckReader{r.Context()}
		cancel()
		return resp, nil
	})}
	req := newDownloadReq("GET", "/d/"+testToken, "dl.demo.example.cn").WithContext(ctx)
	doDownload(t, s, req)
	if s.metrics.originTimeouts.Load() != 0 || s.metrics.partialCount.Load() != 0 || s.disk.pending != 0 || s.metrics.activeOriginFetches.Load() != 0 {
		t.Fatal("cancelled client left an origin read pending until timeout")
	}
	var left int
	if err := s.ticketDB.QueryRow("SELECT max_requests FROM download_tickets WHERE id=1").Scan(&left); err != nil || left != 16 {
		t.Fatalf("client cancelled before transfer quota %d error %v", left, err)
	}
}

func TestOriginIdleTimeoutConfig(t *testing.T) {
	env := validEnv()
	cfg, err := LoadConfig(envMap(env))
	if err != nil || cfg.OriginIdleTimeout != 45*time.Second {
		t.Fatalf("default config %v", err)
	}
	for _, raw := range []string{"0s", "-1s", "45"} {
		env["GATEWAY_ORIGIN_IDLE_TIMEOUT"] = raw
		if _, err := LoadConfig(envMap(env)); err == nil {
			t.Fatalf("invalid duration %q accepted", raw)
		}
	}
	env["GATEWAY_ORIGIN_IDLE_TIMEOUT"] = "1m30s"
	cfg, err = LoadConfig(envMap(env))
	if err != nil || cfg.OriginIdleTimeout != 90*time.Second {
		t.Fatalf("override config %v", err)
	}
}

func TestRestoreCannotChargeReusedTicketID(t *testing.T) {
	s, _ := downloadServer(t, seedDownloadDB(t))
	before := &Ticket{ID: 1, TokenHash: hashTicketToken(testSecret, testToken)}
	if _, err := s.ticketDB.Exec("UPDATE download_tickets SET token_hash='different' WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	if err := s.consumeRequest(t.Context(), before, "stale"); err != errTicketExhausted {
		t.Fatalf("stale ticket result %v", err)
	}
	var left int
	if err := s.ticketDB.QueryRow("SELECT max_requests FROM download_tickets WHERE id=1").Scan(&left); err != nil || left != 16 {
		t.Fatal(left, err)
	}
}

func TestCompletedResponseSurvivesImmediateDisconnect(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	for _, status := range []int{http.StatusOK, http.StatusPartialContent} {
		cw := &countingWriter{ResponseWriter: httptest.NewRecorder(), status: status, n: 3}
		cw.Header().Set("Content-Length", "3")
		if cw.clientAborted(ctx) {
			t.Fatal("complete response counted as aborted", status)
		}
		cw.n--
		if !cw.clientAborted(ctx) {
			t.Fatal("short write counted as complete")
		}
		cw.n++
		cw.err = io.ErrClosedPipe
		if !cw.clientAborted(ctx) {
			t.Fatal("missed write error")
		}
	}
}
