package gateway

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMetricsReporter_ReportsToLoopbackWithBearerToken(t *testing.T) {
	var gotAuth string
	var gotPayload ReportPayload

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&gotPayload); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	m := &metrics{}
	m.cacheHitTotal.Add(3)
	m.cacheMissTotal.Add(1)
	m.clientBytes.Add(2048)
	m.originBytes.Add(512)

	// 传入 nil httpClient（与 run.go 使用独立 client 语义一致），验证可直接上报至 127.0.0.1 且携带 Bearer Token。
	rep := NewMetricsReporter("gw-test-01", srv.URL, m, nil, t.TempDir(), nil, "secret-gw-token")
	rep.ready = func() bool { return false }
	rep.endpoint = "http://gw:3458"
	rep.Report(context.Background())
	if gotPayload.Healthy || gotPayload.Endpoint != rep.endpoint {
		t.Fatalf("incorrect routing state: %+v", gotPayload)
	}

	if gotAuth != "Bearer secret-gw-token" {
		t.Fatalf("Authorization = %q, want %q", gotAuth, "Bearer secret-gw-token")
	}
	if gotPayload.NodeID != "gw-test-01" {
		t.Fatalf("NodeID = %q, want %q", gotPayload.NodeID, "gw-test-01")
	}
	if gotPayload.BytesSent != 2048 || gotPayload.BytesOrigin != 512 {
		t.Fatalf("unexpected bytes payload: sent=%d origin=%d", gotPayload.BytesSent, gotPayload.BytesOrigin)
	}
	if gotPayload.CacheHitRatio != 0.75 {
		t.Fatalf("CacheHitRatio = %v, want 0.75", gotPayload.CacheHitRatio)
	}
}
