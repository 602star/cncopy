package gateway

import (
	"io"
	"log/slog"
	"net/http"
)

// passthroughRange 处理 MISS 非零 Range(§22.10 range_on_miss=passthrough_no_cache):
// 透传 Range 到上游,转发状态/关键头/正文,但不写缓存。
func (s *server) passthroughRange(w http.ResponseWriter, r *http.Request, rd *resolvedDownload) {
	ctx := r.Context()
	resp, err := s.fetchWithRetry(ctx, rd.asset.BrowserDownloadURL, r.Header.Get("Range"))
	if err != nil {
		setOutcome(ctx, "UPSTREAM_ERROR")
		slog.Error("upstream_fetch_error", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "error", err.Error())
		writeError(w, http.StatusBadGateway, "UPSTREAM_UNREACHABLE", "failed to fetch upstream")
		return
	}
	defer resp.Body.Close()

	copyHeader(w.Header(), resp.Header, "Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Content-Disposition")
	w.Header().Set("X-Cache", "BYPASS")
	w.WriteHeader(resp.StatusCode)
	written, err := io.Copy(w, resp.Body)
	if written > 0 {
		s.metrics.originBytes.Add(written)
		addOriginBytes(ctx, written)
	}
	if err != nil {
		slog.Warn("passthrough_write_error", "request_id", requestIDFrom(ctx), "error", err.Error())
	}
}

// copyHeader 从上游响应复制指定头(仅复制存在的)。
func copyHeader(dst, src http.Header, keys ...string) {
	for _, k := range keys {
		if v := src.Values(k); len(v) > 0 {
			for _, vv := range v {
				dst.Add(k, vv)
			}
		}
	}
}
