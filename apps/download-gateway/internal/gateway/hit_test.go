package gateway

import (
	"context"
	"testing"
	"time"
)

func testHitTracker(t *testing.T, flushEvery time.Duration) (*CacheStore, *hitTracker, *metrics) {
	t.Helper()
	cs, err := OpenCacheStore(context.Background(), ":memory:")
	if err != nil {
		t.Fatalf("open cache store: %v", err)
	}
	t.Cleanup(func() { cs.Close() })

	m := &metrics{}
	ht := newHitTracker(cs, flushEvery, 100000, m)
	t.Cleanup(func() { ht.Close() })
	return cs, ht, m
}

func TestHitTrackerFlush(t *testing.T) {
	cs, ht, _ := testHitTracker(t, time.Hour)
	ctx := context.Background()

	if err := cs.MarkReady(ctx, "asset:1", "/tmp/f", 100, nil, time.Now().Add(time.Hour), time.Now()); err != nil {
		t.Fatalf("markready: %v", err)
	}

	for i := 0; i < 5; i++ {
		ht.record("asset:1")
	}
	ht.flush()

	o, err := cs.Get(ctx, "asset:1")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if o.HitCount != 5 {
		t.Fatalf("expected hit_count 5, got %d", o.HitCount)
	}
	if o.LastAccessedAt == nil {
		t.Fatal("expected last_accessed_at to be set")
	}
}

// TestHitTrackerFlushErrorRequeues 验证写回失败时计数重挂回累加器(不丢)。
func TestHitTrackerFlushErrorRequeues(t *testing.T) {
	cs, ht, m := testHitTracker(t, time.Hour)
	ctx := context.Background()

	if err := cs.MarkReady(ctx, "asset:1", "/tmp/f", 100, nil, time.Now().Add(time.Hour), time.Now()); err != nil {
		t.Fatalf("markready: %v", err)
	}
	ht.record("asset:1")
	cs.Close() // 让 FlushHit 失败

	ht.flush()

	if m.hitFlushErrorsTotal.Load() == 0 {
		t.Fatal("expected flush error counted")
	}
	ht.mu.Lock()
	c := ht.counts["asset:1"]
	ht.mu.Unlock()
	if c != 1 {
		t.Fatalf("expected requeued count 1, got %d", c)
	}
}
