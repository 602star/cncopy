package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// serveMiss 处理缓存 MISS(§22.6/§22.9):singleflight + 回源 streaming tee。
//
// 顺序契约(重构时不得打破):
//
//	owner 的 fetchOrigin 内,commitFetch 成功(含 cache.db MarkReady 置 READY)
//	必定发生在 serveMiss 的 `defer s.flight.release(entry)` 之前——因为 release 在
//	fetchOrigin 返回后执行,而 fetchOrigin 仅在 commitFetch 返回 nil 后正常返回。
//	这保证 waiter 被 entry.done 唤醒后,二次 s.cache.Get 能读到 READY 对象并 serveHit。
//	若未来把 MarkReady 挪到 release 之后,waiter 将读到 NOT_FOUND/STALE 而误返 503。
func (s *server) serveMiss(w http.ResponseWriter, r *http.Request, rd *resolvedDownload) {
	ctx := r.Context()

	entry, isOwner := s.flight.acquire(rd.cacheKey)
	if isOwner {
		defer s.flight.release(entry)
		s.fetchOrigin(ctx, w, r, rd)
		return
	}

	// waiter:等待 owner 完成(带超时)。
	s.metrics.singleflightWaiters.Add(1)
	defer s.metrics.singleflightWaiters.Add(-1)
	select {
	case <-entry.done:
		obj, err := s.cache.Get(ctx, rd.cacheKey)
		if err == nil && usableCache(obj, rd.asset) {
			s.serveHit(w, r, rd, obj)
			return
		}
		// 后台预热失败时仍允许用户用当前请求正常回源，无需再扣一次票据。
		if (entry.prewarm || err == nil) && ctx.Err() == nil {
			s.serveMiss(w, r, rd)
			return
		}
		writeError(w, http.StatusServiceUnavailable, "CACHE_PREPARING", "upstream fetch failed")
		setOutcome(ctx, "UPSTREAM_ERROR")
	case <-time.After(s.policy.SingleflightWaitTimeout):
		w.Header().Set("Retry-After", strconv.Itoa(int(s.policy.SingleflightWaitTimeout.Seconds())))
		writeError(w, http.StatusServiceUnavailable, "CACHE_PREPARING", "cache is being prepared; retry later")
		setOutcome(ctx, "WAITER_TIMEOUT")
	case <-ctx.Done():
		setOutcome(ctx, "CLIENT_ABORT")
	}
}

// fetchOrigin owner 回源:开 partial → 上游请求 → tee(client/partial/digest) → commit。
func (s *server) fetchOrigin(ctx context.Context, w http.ResponseWriter, r *http.Request, rd *resolvedDownload) {
	s.metrics.activeOriginFetches.Add(1)
	defer s.metrics.activeOriginFetches.Add(-1)

	upstreamURL := rd.asset.BrowserDownloadURL
	if upstreamURL == "" {
		s.metrics.upstreamErrors.Add(1)
		slog.Error("empty_upstream", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID)
		writeError(w, http.StatusBadGateway, "UPSTREAM_UNREACHABLE", "asset has no upstream url")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	}

	// 使用与客户端断连解耦的 fetchCtx(保留 request_id / result 等值),
	// 使 shouldContinueOnDisconnect 在客户端断开后仍能完成回源落盘与提交。
	fetchCtx, cancelFetch := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelFetch()

	resp, err := s.fetchWithRetry(fetchCtx, upstreamURL, "")
	if err != nil {
		s.metrics.upstreamErrors.Add(1)
		slog.Error("upstream_fetch_error", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "error", err.Error())
		writeError(w, http.StatusBadGateway, "UPSTREAM_UNREACHABLE", "failed to fetch upstream")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
		// 正常回源。
	case http.StatusNotFound, http.StatusGone:
		// §7.11:上游移除。网关对控制库只读,release_assets.status 的 SUSPECTED_REMOVED
		// 由 github-sync worker(M3)负责;此处记录日志并向客户端返回 410。
		slog.Warn("upstream_removed", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "status", resp.StatusCode)
		writeError(w, http.StatusGone, "ASSET_REMOVED", "asset removed upstream")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	case http.StatusTooManyRequests, http.StatusForbidden:
		slog.Warn("upstream_rate_limited", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "status", resp.StatusCode)
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusServiceUnavailable, "UPSTREAM_UNAVAILABLE", "upstream rate limited")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	default:
		s.metrics.upstreamErrors.Add(1)
		slog.Error("upstream_bad_status", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "status", resp.StatusCode)
		writeError(w, http.StatusBadGateway, "UPSTREAM_UNREACHABLE", "upstream returned "+strconv.Itoa(resp.StatusCode))
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	}

	// 单对象体积上限保护(MaxObjectSize,默认 5GB):避免超大上游文件打满缓存盘。
	if s.policy.MaxObjectSize > 0 && resp.ContentLength > s.policy.MaxObjectSize {
		slog.Warn("upstream_object_too_large", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "content_length", resp.ContentLength, "max_bytes", s.policy.MaxObjectSize)
		writeError(w, http.StatusBadGateway, "OBJECT_TOO_LARGE", "upstream asset exceeds max cache object size")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	}

	// 打开 partial(cache_key 哈希路径,避免非法文件名字符)。
	partialPath := cachePartialPath(s.cfg.CacheRoot, rd.cacheKey)
	if err := os.MkdirAll(filepath.Dir(partialPath), 0o755); err != nil {
		slog.Error("partial_mkdir_error", "request_id", requestIDFrom(ctx), "error", err.Error())
		writeError(w, http.StatusInternalServerError, "INTERNAL", "internal error")
		return
	}
	partial, err := os.OpenFile(partialPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		slog.Error("partial_open_error", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "error", err.Error())
		writeError(w, http.StatusInternalServerError, "INTERNAL", "internal error")
		return
	}
	s.metrics.partialCount.Add(1)
	committed := false
	defer func() {
		partial.Close()
		if !committed {
			_ = os.Remove(partialPath)
		}
		s.metrics.partialCount.Add(-1)
	}()

	// 响应头(首字节即开始下发,边回源边发送)。
	contentType := nullableString(rd.asset.ContentType)
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", contentDisposition(rd.asset.Name))
	w.Header().Set("X-Cache", "MISS")
	w.WriteHeader(http.StatusOK)

	// tee:上游 → (partial | client | sha256)。
	hasher := sha256.New()
	buf := make([]byte, 32*1024)
	var total int64
	clientBroken := false
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			total += int64(n)
			if _, werr := partial.Write(buf[:n]); werr != nil {
				setOutcome(ctx, "INTERNAL")
				slog.Error("partial_write_error", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "error", werr.Error())
				return
			}
			if !clientBroken {
				if _, werr := w.Write(buf[:n]); werr != nil {
					slog.Warn("client_write_error", "request_id", requestIDFrom(ctx), "error", werr.Error())
					clientBroken = true
					// 断线策略(§7.8):不满足继续条件则取消回源并丢弃 partial。
					if !shouldContinueOnDisconnect(s.policy.continueOnDisconnect(rd.asset.Size), rd.asset.Size, total) {
						slog.Warn("disconnect_cancel_fetch", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "downloaded", total)
						setOutcome(ctx, "CLIENT_ABORT")
						cancelFetch()
						return
					}
				}
			}
			hasher.Write(buf[:n])
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			setOutcome(ctx, "UPSTREAM_ERROR")
			slog.Error("upstream_read_error", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "error", readErr.Error())
			return
		}
	}

	// 落盘:fsync + 关闭 partial 句柄,再原子 rename(Windows 上重命名前必须关闭句柄)。
	digestHex := hex.EncodeToString(hasher.Sum(nil))
	if err := partial.Sync(); err != nil {
		setOutcome(ctx, "INTERNAL")
		slog.Error("partial_sync_error", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "error", err.Error())
		return
	}
	if err := partial.Close(); err != nil {
		setOutcome(ctx, "INTERNAL")
		slog.Error("partial_close_error", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "error", err.Error())
		return
	}

	s.metrics.originBytes.Add(total)
	addOriginBytes(ctx, total)

	// 校验 size + digest 并提交(§22.7);失败则丢弃 partial,绝不 READY。
	if err := s.commitFetch(fetchCtx, rd, partialPath, total, digestHex); err != nil {
		s.metrics.digestErrors.Add(1)
		slog.Error("commit_error", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "error", err.Error())
		setOutcome(ctx, "DIGEST_FAIL")
		return
	}
	committed = true
	slog.Info("cache_committed", "request_id", requestIDFrom(ctx), "cache_key", rd.cacheKey, "size", total, "digest", digestHex)
}
