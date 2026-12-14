package gateway

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// internalAuth 验证 X-Internal-Token 与 INTERNAL_TOKEN 环境变量一致。
func (s *server) internalAuth(r *http.Request) bool {
	if s.cfg.InternalToken == "" {
		return false
	}
	token := r.Header.Get("X-Internal-Token")
	return subtle.ConstantTimeCompare([]byte(token), []byte(s.cfg.InternalToken)) == 1
}

// purgeRequest 缓存清理请求体。
type purgeRequest struct {
	CacheKey string `json:"cache_key"`
	All      bool   `json:"all"`
}

// purgeHandler 实现 POST /internal/cache/purge。
// 按 cacheKey 删除缓存元数据 + 对应磁盘文件；或 all=true 清空全部缓存。
func (s *server) purgeHandler(w http.ResponseWriter, r *http.Request) {
	if !s.internalAuth(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	var req purgeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()

	var purged int

	id, parseErr := strconv.ParseInt(strings.TrimPrefix(req.CacheKey, "asset:"), 10, 64)
	if req.All || (strings.HasPrefix(req.CacheKey, "asset:") && parseErr == nil && id > 0) {
		// 兼容按资产 ID 清除所有版本
		objects, err := s.cache.ListObjects(ctx)
		if err != nil {
			slog.Error("cache_purge_list_error", "error", err.Error())
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "list_failed"})
			return
		}
		for _, o := range objects {
			if !req.All && o.CacheKey != req.CacheKey && !strings.HasPrefix(o.CacheKey, req.CacheKey+":") {
				continue
			}
			if err := s.removeCacheObject(ctx, &o); err != nil {
				slog.Warn("cache_purge_remove_error", "cache_key", o.CacheKey, "error", err.Error())
			} else {
				purged++
			}
		}
		if !req.All && purged == 0 {
			writeJSON(w, 404, map[string]string{"error": "not_found"})
			return
		}
	} else if req.CacheKey != "" {
		// 按 cacheKey 精确删除
		o, err := s.cache.Get(ctx, req.CacheKey)
		if err != nil {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
			return
		}
		if err := s.removeCacheObject(ctx, o); err != nil {
			slog.Error("cache_purge_remove_error", "cache_key", req.CacheKey, "error", err.Error())
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "remove_failed"})
			return
		}
		purged = 1
	} else {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "cache_key or all required"})
		return
	}

	slog.Info("cache_purge_complete", "purged", purged)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "purged": purged})
}

// removeCacheObject 删除缓存对象：先删磁盘文件，再删元数据（best-effort）。
func (s *server) removeCacheObject(ctx context.Context, o *CacheObject) error {
	// 删除磁盘文件
	if o.Path != "" {
		absPath := o.Path
		if !filepath.IsAbs(absPath) {
			absPath = filepath.Join(s.cfg.CacheRoot, o.Path)
		}
		// 安全检查：复用 pathWithinRoot(filepath.Rel 语义)，确保路径严格落在 cacheRoot 内。
		absPath = filepath.Clean(absPath)
		cacheRoot := filepath.Clean(s.cfg.CacheRoot)

		if !pathWithinRoot(cacheRoot, absPath) {
			slog.Warn("cache_purge_path_unsafe", "path", absPath, "cache_root", cacheRoot)
			// 路径不安全，不删文件也不删元数据，避免孤儿文件
			return nil
		}
		if err := os.Remove(absPath); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	// 删除元数据
	return s.cache.Invalidate(ctx, o.CacheKey)
}

// drainHandler 实现 POST /internal/drain（开始排水）和 GET /internal/drain（查询状态）。
func (s *server) drainHandler(w http.ResponseWriter, r *http.Request) {
	if !s.internalAuth(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	switch r.Method {
	case http.MethodPost:
		// 开始排水
		s.draining.Store(1)
		slog.Info("drain_started")
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":                    true,
			"draining":              true,
			"active_downloads":      s.metrics.activeDownloads.Load(),
			"active_origin_fetches": s.metrics.activeOriginFetches.Load(),
		})

	case http.MethodGet:
		// 查询排水状态
		active := s.metrics.activeDownloads.Load()
		draining := s.draining.Load() == 1
		writeJSON(w, http.StatusOK, map[string]any{
			"draining":              draining,
			"active_downloads":      active,
			"active_origin_fetches": s.metrics.activeOriginFetches.Load(),
			"drained":               draining && active == 0,
		})

	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
	}
}
