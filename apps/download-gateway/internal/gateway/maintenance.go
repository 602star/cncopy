package gateway

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"github.com/cncopy/download-gateway/internal/contract"
)

// maintenanceLoop 每 5 分钟运行一次维护(§22.11)。
func (s *server) maintenanceLoop(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := s.runMaintenance(ctx); err != nil {
				slog.Warn("maintenance_error", "error", err.Error())
				continue
			}
			s.runPrewarm(ctx)
		}
	}
}

// runMaintenance 执行一轮维护:orphan partial → 单次 ListObjects 快照 → 清理无效 → LRU 淘汰。
func (s *server) runMaintenance(ctx context.Context) error {
	if err := s.cleanOrphanPartial(); err != nil {
		return err
	}
	objs, err := s.cache.ListObjects(ctx)
	if err != nil {
		return err
	}
	remaining := s.cleanupInvalidObjects(ctx, objs)
	s.evictByWatermark(ctx, remaining)
	return nil
}

// cleanOrphanPartial 清理超过 partial_max_age 的孤儿 partial 文件。
func (s *server) cleanOrphanPartial() error {
	partialDir := filepath.Join(s.cfg.CacheRoot, "partial")
	entries, err := os.ReadDir(partialDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	cutoff := time.Now().Add(-s.policy.PartialMaxAge)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		p := filepath.Join(partialDir, e.Name())
		info, err := e.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			if err := os.Remove(p); err != nil {
				slog.Warn("orphan_partial_remove_error", "path", p, "error", err.Error())
			}
		}
	}
	return nil
}

// cleanupInvalidObjects 单次遍历合并「过期删除」与「文件缺失 reconcile」:
// 过期对象移除文件 + invalidate;READY 但文件缺失的对象 invalidate。
// 返回仍有效的对象切片,避免 evictByWatermark 重复扣减已删除对象体积。
func (s *server) cleanupInvalidObjects(ctx context.Context, objs []CacheObject) []CacheObject {
	now := time.Now()
	remaining := make([]CacheObject, 0, len(objs))
	for _, o := range objs {
		expired := now.After(o.ExpiresAt)
		missing := o.Status == contract.CacheStatusReady && !fileExists(o.Path)
		if !expired && !missing {
			remaining = append(remaining, o)
			continue
		}
		if expired {
			_ = os.Remove(o.Path)
		}
		if err := s.cache.Invalidate(ctx, o.CacheKey); err != nil {
			if expired {
				slog.Warn("expired_invalidate_error", "cache_key", o.CacheKey, "error", err.Error())
			} else {
				slog.Warn("reconcile_invalidate_error", "cache_key", o.CacheKey, "error", err.Error())
			}
		}
	}
	return remaining
}

// evictByWatermark 磁盘使用超过 high_watermark 时,按 LRU 淘汰到 low_watermark 以下。
// 只调用一次 diskUsage,淘汰循环内用「初始 used - 累减 o.Size」近似,避免反复 statfs。
func (s *server) evictByWatermark(ctx context.Context, objs []CacheObject) {
	ratio, used, total := diskUsage(s.cfg.CacheRoot)
	if ratio < 0 || total == 0 || ratio*100 < float64(s.policy.HighWatermark) {
		return
	}
	lowBytes := uint64(float64(total) * float64(s.policy.LowWatermark) / 100)
	if used <= lowBytes {
		return
	}

	for _, o := range objs {
		if used <= lowBytes {
			return
		}
		_ = os.Remove(o.Path)
		if err := s.cache.Invalidate(ctx, o.CacheKey); err != nil {
			slog.Warn("evict_invalidate_error", "cache_key", o.CacheKey, "error", err.Error())
		}
		if o.Size > 0 {
			if uint64(o.Size) >= used {
				used = 0
			} else {
				used -= uint64(o.Size)
			}
		}
	}
}
