package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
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
// 可复用的对象必须先提交再唤醒等待者。直传没有缓存可共享，尽早放行其他请求。
func (s *server) serveMiss(w http.ResponseWriter, r *http.Request, rd *resolvedDownload) {
	ctx := r.Context()
	if rd.asset.Size > s.policy.MaxObjectSize && s.policy.MaxObjectSize > 0 {
		writeError(w, 502, "OBJECT_TOO_LARGE", "asset exceeds object limit")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	}

	entry, isOwner := s.flight.acquire(rd.cacheKey)
	if isOwner {
		defer s.flight.release(entry)
		s.fetchOrigin(ctx, w, r, rd, entry)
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
		if (entry.prewarm || entry.bypass || err == nil) && ctx.Err() == nil {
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
func (s *server) fetchOrigin(ctx context.Context, w http.ResponseWriter, r *http.Request, rd *resolvedDownload, entry *fetchEntry) {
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

	// 断开时也要能中断正在等待的响应头或正文。仅已开始落盘且达到策略阈值的对象可继续回填。
	fetchCtx, cancelFetch := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelFetch()
	size := rd.asset.Size
	policy := s.policy.continueOnDisconnect(size)
	strict := s.verifyBeforeSending(r)
	stop := context.AfterFunc(ctx, func() {
		if n := entry.cached.Load(); strict || n == 0 || !shouldContinueOnDisconnect(policy, size, n) {
			cancelFetch()
		}
	})
	defer stop()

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

	s.streamOrigin(fetchCtx, w, r, rd, entry, resp)
}

func (s *server) streamOrigin(fetchCtx context.Context, w http.ResponseWriter, r *http.Request, rd *resolvedDownload, entry *fetchEntry, resp *http.Response) {
	ctx := r.Context()
	var err error
	// 单对象体积上限保护(MaxObjectSize,默认 5GB):避免超大上游文件打满缓存盘。
	if s.policy.MaxObjectSize > 0 && resp.ContentLength > s.policy.MaxObjectSize {
		slog.Warn("upstream_object_too_large", "request_id", requestIDFrom(ctx), "asset_id", rd.asset.ID, "content_length", resp.ContentLength, "max_bytes", s.policy.MaxObjectSize)
		writeError(w, http.StatusBadGateway, "OBJECT_TOO_LARGE", "upstream asset exceeds max cache object size")
		setOutcome(ctx, "UPSTREAM_ERROR")
		return
	}

	if rd.asset.Size > 0 && resp.ContentLength >= 0 && resp.ContentLength != rd.asset.Size {
		s.metrics.digestErrors.Add(1)
		setOutcome(ctx, "DIGEST_FAIL")
		writeError(w, 502, "SIZE_MISMATCH", "unexpected origin size")
		return
	}
	expected := rd.asset.Size
	if expected <= 0 {
		expected = resp.ContentLength
	}
	limit := expected
	if limit <= 0 {
		limit = s.policy.MaxObjectSize
	}
	strict := s.verifyBeforeSending(r)
	var reserved *reservation
	if !entry.bypass {
		reserved = s.reserveCache(limit)
	}
	var partial *os.File
	if reserved != nil {
		defer reserved.release()
		dir := filepath.Dir(cachePartialPath(s.cfg.CacheRoot, rd.cacheKey))
		if err = os.MkdirAll(dir, 0755); err == nil {
			partial, err = os.CreateTemp(dir, "download-*.partial")
		}
		if err != nil {
			slog.Warn("partial_open_error", "asset_id", rd.asset.ID, "error", err)
		}
	}
	if partial == nil {
		if strict {
			w.Header().Set("Retry-After", "30")
			writeError(w, 503, "CACHE_UNAVAILABLE", "insufficient storage for verification")
			setOutcome(ctx, "INTERNAL")
			return
		}
		entry.bypass = true
		if entry.done != nil {
			s.flight.release(entry)
		}
		if res := resultFrom(ctx); res != nil {
			res.cacheMode = "BYPASS"
		}
	} else {
		s.metrics.partialCount.Add(1)
		defer s.metrics.partialCount.Add(-1)
		defer os.Remove(partial.Name())
		defer partial.Close()
	}

	// 默认流式模式保留最后一块。中途失败不能以正常 EOF 结束已有的 200 响应。
	started, clientBroken := false, false
	var total int64
	defer func() { s.metrics.originBytes.Add(total); addOriginBytes(ctx, total) }()
	fail := func(outcome, code string) {
		setOutcome(ctx, outcome)
		if outcome == "DIGEST_FAIL" {
			s.metrics.digestErrors.Add(1)
		}
		if clientBroken {
			return
		}
		if started {
			panic(http.ErrAbortHandler)
		}
		writeError(w, 502, code, "failed to receive verified upstream file")
	}
	send := func(data []byte) bool {
		if !started {
			started = true
			contentType := nullableString(rd.asset.ContentType)
			if contentType == "" {
				contentType = "application/octet-stream"
			}
			w.Header().Set("Content-Type", contentType)
			w.Header().Set("Content-Disposition", contentDisposition(rd.asset.Name))
			w.Header().Set("Accept-Ranges", "bytes")
			if expected > 0 {
				w.Header().Set("Content-Length", strconv.FormatInt(expected, 10))
			}
			if entry.bypass {
				w.Header().Set("X-Cache", "BYPASS")
			} else {
				w.Header().Set("X-Cache", "MISS")
			}
			setAssetETag(w, rd.asset.Digest)
			w.WriteHeader(200)
		}
		if _, err := w.Write(data); err != nil {
			clientBroken = true
			setOutcome(ctx, "CLIENT_ABORT")
			return partial != nil && shouldContinueOnDisconnect(s.policy.continueOnDisconnect(rd.asset.Size), rd.asset.Size, total)
		}
		return true
	}
	hasher := sha256.New()
	buf := make([]byte, 32<<10)
	tail := make([]byte, 0, len(buf))
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			total += int64(n)
			if limit > 0 && total > limit {
				fail("DIGEST_FAIL", "SIZE_MISMATCH")
				return
			}
			if partial != nil {
				if _, err = partial.Write(buf[:n]); err != nil {
					if strict {
						fail("INTERNAL", "CACHE_WRITE_FAILED")
						return
					}
					partial.Close()
					partial = nil
					entry.cached.Store(0)
					entry.bypass = true
					if entry.done != nil {
						s.flight.release(entry)
					}
					if res := resultFrom(ctx); res != nil {
						res.cacheMode = "BYPASS"
					}
					reserved.release()
				} else {
					reserved.consume(int64(n))
					entry.cached.Store(total)
				}
			}
			hasher.Write(buf[:n])
			if !strict && !clientBroken {
				if len(tail) > 0 && !send(tail) {
					return
				}
				tail = append(tail[:0], buf[:n]...)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			if errors.Is(readErr, context.Canceled) && ctx.Err() != nil {
				setOutcome(ctx, "CLIENT_ABORT")
				return
			}
			fail("UPSTREAM_ERROR", "UPSTREAM_TRUNCATED")
			return
		}
	}
	digestHex := hex.EncodeToString(hasher.Sum(nil))
	if (expected > 0 && total != expected) || verifyDigest(rd.asset.Digest, digestHex) != nil {
		fail("DIGEST_FAIL", "INTEGRITY_MISMATCH")
		return
	}
	if partial != nil {
		err = partial.Sync()
		if closeErr := partial.Close(); err == nil {
			err = closeErr
		}
		if err == nil {
			err = s.commitFetch(fetchCtx, rd, partial.Name(), total, digestHex)
		}
		if err != nil {
			slog.Warn("cache_commit_failed", "asset_id", rd.asset.ID, "error", err)
			if strict {
				fail("INTERNAL", "CACHE_WRITE_FAILED")
				return
			}
		}
	}
	if strict {
		obj, err := s.cache.Get(ctx, rd.cacheKey)
		if err != nil || !usableCache(obj, rd.asset) {
			fail("INTERNAL", "CACHE_UNAVAILABLE")
			return
		}
		s.flight.release(entry)
		s.serveCached(w, r, rd, obj, true)
		return
	}
	if !clientBroken {
		send(tail)
	}
}
