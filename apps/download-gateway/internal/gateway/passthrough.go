package gateway

import (
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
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

	if resp.StatusCode == http.StatusOK {
		// 上游忽略 Range 时按照整文件响应校验，不能将整文件拼到半截文件后。
		s.streamOrigin(ctx, w, r, rd, &fetchEntry{bypass: true}, resp)
		return
	}
	if resp.StatusCode != http.StatusPartialContent {
		copyHeader(w.Header(), resp.Header, "Content-Range", "Retry-After")
		status := resp.StatusCode
		if status < 400 {
			status = http.StatusBadGateway
		}
		setOutcome(ctx, "UPSTREAM_ERROR")
		writeError(w, status, "UPSTREAM_RANGE_ERROR", "range request failed")
		return
	}
	size, ok := rangeLength(r.Header.Get("Range"), resp.Header.Get("Content-Range"), rd.asset.Size)
	if !ok || (resp.ContentLength >= 0 && resp.ContentLength != size) || (s.policy.MaxObjectSize > 0 && size > s.policy.MaxObjectSize) {
		setOutcome(ctx, "UPSTREAM_ERROR")
		writeError(w, 502, "INVALID_CONTENT_RANGE", "invalid upstream range")
		return
	}
	copyHeader(w.Header(), resp.Header, "Content-Type", "Content-Range", "Content-Disposition")
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("Accept-Ranges", "bytes")
	setAssetETag(w, rd.asset.Digest)
	w.Header().Set("X-Cache", "BYPASS")
	w.WriteHeader(http.StatusPartialContent)
	// 仅由 Write 记录客户端错误，避免 ReadFrom 将上游截断也记为客户端断开。
	written, err := io.CopyN(struct{ io.Writer }{w}, resp.Body, size)
	s.metrics.originBytes.Add(written)
	addOriginBytes(ctx, written)
	if err != nil {
		cw, _ := w.(*countingWriter)
		if ctx.Err() != nil || (cw != nil && cw.err != nil) {
			setOutcome(ctx, "CLIENT_ABORT")
		} else {
			setOutcome(ctx, "UPSTREAM_ERROR")
		}
		panic(http.ErrAbortHandler)
	}
}

// 校验单段起止位置和文件总长，包括尾部和开放式分段。
func rangeLength(request, received string, expected int64) (int64, bool) {
	span, rawTotal, ok := strings.Cut(received, "/")
	total, err := strconv.ParseInt(rawTotal, 10, 64)
	if !ok || err != nil || total <= 0 || (expected > 0 && total != expected) || !strings.HasPrefix(request, "bytes=") {
		return 0, false
	}
	first, last, ok := strings.Cut(strings.TrimPrefix(request, "bytes="), "-")
	if !ok {
		return 0, false
	}
	start, end := int64(0), total-1
	if first == "" {
		suffix, err := strconv.ParseInt(last, 10, 64)
		if err != nil || suffix <= 0 {
			return 0, false
		}
		start = max(0, total-suffix)
	} else {
		start, err = strconv.ParseInt(first, 10, 64)
		if err != nil || start < 0 || start >= total {
			return 0, false
		}
		if last != "" {
			end, err = strconv.ParseInt(last, 10, 64)
			if err != nil || end < start {
				return 0, false
			}
			end = min(end, total-1)
		}
	}
	return end - start + 1, span == "bytes "+strconv.FormatInt(start, 10)+"-"+strconv.FormatInt(end, 10)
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
