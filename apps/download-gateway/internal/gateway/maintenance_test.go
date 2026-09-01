package gateway

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// TestMaintenanceCleanupMixed 验证单次遍历同时处理「过期对象」与「文件缺失对象」,且保留有效对象。
func TestMaintenanceCleanupMixed(t *testing.T) {
	s := commitTestServer(t)
	ctx := context.Background()
	// 本测试只验证 cleanupInvalidObjects,关闭水位淘汰避免受真实磁盘占用影响。
	s.policy.HighWatermark = 101

	// 过期对象(文件存在,ExpiresAt 过去) → 文件 + 元数据都应删除
	expiredPath := filepath.Join(t.TempDir(), "expired.bin")
	if err := os.WriteFile(expiredPath, []byte("x"), 0o644); err != nil {
		t.Fatalf("write expired: %v", err)
	}
	past := time.Now().Add(-time.Hour)
	if err := s.cache.MarkReady(ctx, "asset:expired", expiredPath, 1, nil, past, past); err != nil {
		t.Fatalf("MarkReady expired: %v", err)
	}

	// 缺失对象(READY 但文件不存在) → 仅元数据删除
	missingPath := filepath.Join(t.TempDir(), "missing.bin")
	now := time.Now()
	if err := s.cache.MarkReady(ctx, "asset:missing", missingPath, 1, nil, now.Add(time.Hour), now); err != nil {
		t.Fatalf("MarkReady missing: %v", err)
	}

	// 有效对象(文件存在,ExpiresAt 未来) → 应保留
	validPath := filepath.Join(t.TempDir(), "valid.bin")
	if err := os.WriteFile(validPath, []byte("v"), 0o644); err != nil {
		t.Fatalf("write valid: %v", err)
	}
	if err := s.cache.MarkReady(ctx, "asset:valid", validPath, 1, nil, now.Add(time.Hour), now); err != nil {
		t.Fatalf("MarkReady valid: %v", err)
	}

	if err := s.runMaintenance(ctx); err != nil {
		t.Fatalf("runMaintenance: %v", err)
	}

	if _, err := s.cache.Get(ctx, "asset:expired"); err != ErrNotFound {
		t.Errorf("expired object should be invalidated; err = %v", err)
	}
	if fileExists(expiredPath) {
		t.Errorf("expired object file should be removed")
	}
	if _, err := s.cache.Get(ctx, "asset:missing"); err != ErrNotFound {
		t.Errorf("missing object should be invalidated; err = %v", err)
	}
	if _, err := s.cache.Get(ctx, "asset:valid"); err != nil {
		t.Errorf("valid object should remain; err = %v", err)
	}
}

// TestEvictByWatermarkBelowThreshold 验证磁盘未超水位时 early-return、不淘汰。
// 通过把 HighWatermark 设为 101(不可达)做确定性测试,避免依赖真实磁盘占用。
func TestEvictByWatermarkBelowThreshold(t *testing.T) {
	s := commitTestServer(t)
	ctx := context.Background()
	s.policy.HighWatermark = 101 // 水位不可达 → 必然 early-return

	filePath := filepath.Join(t.TempDir(), "obj.bin")
	if err := os.WriteFile(filePath, []byte("keep"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	now := time.Now()
	if err := s.cache.MarkReady(ctx, "asset:keep", filePath, 4, nil, now.Add(time.Hour), now); err != nil {
		t.Fatalf("MarkReady: %v", err)
	}

	objs, err := s.cache.ListObjects(ctx)
	if err != nil {
		t.Fatalf("ListObjects: %v", err)
	}
	s.evictByWatermark(ctx, objs)

	if _, err := s.cache.Get(ctx, "asset:keep"); err != nil {
		t.Errorf("object should remain below watermark; err = %v", err)
	}
}
