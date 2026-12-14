package gateway

import (
	"sync"
	"testing"
)

func TestDownloadLimiterAcquireRelease(t *testing.T) {
	l := newDownloadLimiter(3)
	if l == nil {
		t.Fatal("newDownloadLimiter(3) should not return nil")
	}
	if l.capacity() != 3 {
		t.Fatalf("capacity = %d, want 3", l.capacity())
	}

	// 获取 3 个槽位
	if !l.acquire() {
		t.Error("acquire 1 should succeed")
	}
	if !l.acquire() {
		t.Error("acquire 2 should succeed")
	}
	if !l.acquire() {
		t.Error("acquire 3 should succeed")
	}
	if l.inUseCount() != 3 {
		t.Errorf("inUse = %d, want 3", l.inUseCount())
	}

	// 第 4 个应失败
	if l.acquire() {
		t.Error("acquire 4 should fail (capacity 3)")
	}

	// 释放一个后应可再次获取
	l.release()
	if l.inUseCount() != 2 {
		t.Errorf("inUse after release = %d, want 2", l.inUseCount())
	}
	if !l.acquire() {
		t.Error("acquire after release should succeed")
	}

	// 清理
	l.release()
	l.release()
	l.release()
}

func TestDownloadLimiterUnlimited(t *testing.T) {
	l := newDownloadLimiter(0)
	if l != nil {
		t.Error("newDownloadLimiter(0) should return nil (unlimited)")
	}

	// nil limiter 的 acquire 始终返回 true
	if !l.acquire() {
		t.Error("nil limiter acquire should succeed")
	}
	l.release() // 不应 panic
}

func TestDownloadLimiterConcurrent(t *testing.T) {
	l := newDownloadLimiter(10)
	if l == nil {
		t.Fatal("newDownloadLimiter(10) should not return nil")
	}

	// acquire 达到上限时立即拒绝。等所有请求都已尝试后再释放，避免依赖 goroutine 调度顺序。
	release := make(chan struct{})
	results := make(chan bool, 50)
	var wg sync.WaitGroup
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok := l.acquire()
			results <- ok
			if ok {
				<-release
				l.release()
			}
		}()
	}
	count := 0
	for range 50 {
		if <-results {
			count++
		}
	}
	held := l.inUseCount()
	close(release)
	wg.Wait()
	if count != 10 || held != 10 || l.inUseCount() != 0 {
		t.Fatalf("acquired=%d held=%d after release=%d", count, held, l.inUseCount())
	}
	// 释放后 50 次顺序请求都应能正常使用槽位。
	for range 50 {
		if !l.acquire() {
			t.Fatal("slot not reusable")
		}
		l.release()
	}
}

func TestDownloadLimiterSetCapacity(t *testing.T) {
	l := newDownloadLimiter(10)
	if l == nil {
		t.Fatal("newDownloadLimiter(10) should not return nil")
	}

	// 占用 5 个槽位
	for i := 0; i < 5; i++ {
		l.acquire()
	}
	if l.inUseCount() != 5 {
		t.Fatalf("inUse = %d, want 5", l.inUseCount())
	}

	// 缩小到 3
	l.setCapacity(3)
	if l.capacity() != 3 {
		t.Errorf("capacity after shrink = %d, want 3", l.capacity())
	}

	// 新 acquire 应失败(已占用 5,容量 3)
	if l.acquire() {
		t.Error("acquire after shrink should fail (inUse=5 > max=3)")
	}

	// 释放 3 个,占用数降为 2
	l.release()
	l.release()
	l.release()
	if l.inUseCount() != 2 {
		t.Errorf("inUse after 3 releases = %d, want 2", l.inUseCount())
	}

	// 现在应能再获取 1 个(容量 3,占用 2+1=3)
	if !l.acquire() {
		t.Error("acquire with inUse=2 max=3 should succeed")
	}

	// 清理
	l.release()
	l.release()
	l.release()
}

func TestDownloadLimiterNegative(t *testing.T) {
	l := newDownloadLimiter(-1)
	if l != nil {
		t.Error("newDownloadLimiter(-1) should return nil")
	}
}

func TestDownloadLimiterReleaseBelowZero(t *testing.T) {
	l := newDownloadLimiter(5)
	// 不应 panic
	l.release()
	l.release()
	if l.inUseCount() != 0 {
		t.Errorf("inUse after over-release = %d, want 0", l.inUseCount())
	}
}
