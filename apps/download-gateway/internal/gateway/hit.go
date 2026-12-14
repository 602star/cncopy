package gateway

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// serveHit 处理缓存 HIT(§22.5/§7.3):流式返回 200/206,支持 Range/If-Range。
func (s *server) serveHit(w http.ResponseWriter, r *http.Request, rd *resolvedDownload, obj *CacheObject) {
	s.serveCached(w, r, rd, obj, false)
}

func (s *server) serveCached(w http.ResponseWriter, r *http.Request, rd *resolvedDownload, obj *CacheObject, fresh bool) {
	f, err := os.Open(obj.Path)
	if err != nil {
		slog.Error("cache_open_error",
			"request_id", requestIDFrom(r.Context()), "cache_key", obj.CacheKey, "path", obj.Path, "error", err.Error())
		// 文件打不开 → invalidate → 转 MISS。
		_ = s.cache.Invalidate(r.Context(), obj.CacheKey)
		if fresh {
			writeError(w, http.StatusServiceUnavailable, "CACHE_UNAVAILABLE", "cache unavailable")
			return
		}
		s.serveMiss(w, r, rd)
		return
	}
	defer f.Close()
	if s.verifyBeforeSending(r) && r.Method != http.MethodHead && !verifyOpenFile(r.Context(), f, rd.asset) {
		if r.Context().Err() != nil {
			return
		}
		s.metrics.digestErrors.Add(1)
		_ = s.removeCacheObject(r.Context(), obj)
		if fresh {
			setOutcome(r.Context(), "DIGEST_FAIL")
			writeError(w, http.StatusBadGateway, "DIGEST_FAIL", "cache file verification failed")
			return
		}
		if res := resultFrom(r.Context()); res != nil {
			res.cacheMode = "MISS"
		}
		s.serveMiss(w, r, rd)
		return
	}
	if !fresh {
		s.metrics.cacheHitTotal.Add(1)
	}

	contentType := nullableString(rd.asset.ContentType)
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", contentDisposition(rd.asset.Name))
	w.Header().Set("Accept-Ranges", "bytes")
	if fresh {
		w.Header().Set("X-Cache", "MISS")
	} else {
		w.Header().Set("X-Cache", "HIT")
	}
	setAssetETag(w, obj.Digest)

	// 命中统计改为纯内存累加,由 hitTracker 定时批量写回(不阻塞响应)。
	// hits 为 nil(测试/最小化 server)时跳过统计,与 events 的 best-effort 语义一致。
	if !fresh && s.hits != nil {
		s.hits.record(obj.CacheKey)
	}

	// ServeContent 处理 Range/206/Content-Range/If-Range/Content-Length。
	cw := &countingWriter{ResponseWriter: w}
	http.ServeContent(cw, r, filepath.Base(obj.Path), obj.CreatedAt, f)
	if fresh {
		return
	}
	s.metrics.cacheHitBytes.Add(cw.n)
	addCacheBytes(r.Context(), cw.n)
}

// hitTracker 进程内累加缓存命中计数,定时批量写回 cache_objects,避免每次 HIT
// 都触发一次 goroutine + 单连接 UPDATE(热点)。
type hitTracker struct {
	mu         sync.Mutex
	counts     map[string]int64
	flushEvery time.Duration
	maxKeys    int
	cache      *CacheStore
	metrics    *metrics
	stop       chan struct{}
	done       chan struct{}
}

func newHitTracker(cache *CacheStore, flushEvery time.Duration, maxKeys int, m *metrics) *hitTracker {
	if flushEvery <= 0 {
		flushEvery = defaultHitFlushInterval
	}
	if maxKeys <= 0 {
		maxKeys = defaultHitMaxKeys
	}
	if m == nil {
		m = &metrics{}
	}
	ht := &hitTracker{
		counts:     make(map[string]int64),
		flushEvery: flushEvery,
		maxKeys:    maxKeys,
		cache:      cache,
		metrics:    m,
		stop:       make(chan struct{}),
		done:       make(chan struct{}),
	}
	go ht.loop()
	return ht
}

// record 命中时累加(纯内存,无 DB、无 goroutine)。
func (ht *hitTracker) record(cacheKey string) {
	ht.mu.Lock()
	defer ht.mu.Unlock()
	if _, ok := ht.counts[cacheKey]; !ok && len(ht.counts) >= ht.maxKeys {
		ht.metrics.hitDroppedTotal.Add(1)
		return
	}
	ht.counts[cacheKey]++
}

func (ht *hitTracker) loop() {
	defer close(ht.done)
	ticker := time.NewTicker(ht.flushEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			ht.flush()
		case <-ht.stop:
			ht.flush()
			return
		}
	}
}

// flush 交换快照后在单事务内批量写回;失败重挂回累加器,下一周期重试。
func (ht *hitTracker) flush() {
	snapshot := ht.swap()
	if len(snapshot) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := ht.cache.FlushHitsBatch(ctx, snapshot); err != nil {
		ht.mu.Lock()
		for key, delta := range snapshot {
			ht.counts[key] += delta
		}
		ht.mu.Unlock()
		ht.metrics.hitFlushErrorsTotal.Add(1)
		slog.Warn("hit_flush_error", "keys", len(snapshot), "error", err.Error())
	}
}

// swap 原子取出并清空累加器快照。
func (ht *hitTracker) swap() map[string]int64 {
	ht.mu.Lock()
	defer ht.mu.Unlock()
	if len(ht.counts) == 0 {
		return nil
	}
	snapshot := ht.counts
	ht.counts = make(map[string]int64, len(snapshot))
	return snapshot
}

// Close 停止循环并做最终 flush。
func (ht *hitTracker) Close() {
	close(ht.stop)
	<-ht.done
}

// fileExists 判断路径是否指向已存在文件(非目录)。
func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

// contentDisposition 生成安全的 Content-Disposition(§14.3:防 header injection)。
func contentDisposition(name string) string {
	// 仅取 basename,删除控制字符与引号。
	base := filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	base = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || r == '"' {
			return -1
		}
		return r
	}, base)
	if base == "" {
		base = "download"
	}
	// ASCII 回退 + RFC 5987 编码的 UTF-8 名(适配中文文件名)。
	fallback := make([]byte, 0, len(base))
	for _, r := range base {
		if r < 0x80 && r != '"' && r != '\\' {
			fallback = append(fallback, byte(r))
		} else {
			fallback = append(fallback, '_')
		}
	}
	return fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, string(fallback), url.PathEscape(base))
}
