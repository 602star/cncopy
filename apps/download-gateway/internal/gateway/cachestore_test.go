package gateway

import (
	"context"
	"testing"
	"time"
)

// TestListObjectsLRUOrder 验证 ListObjects 的 LRU 排序:
// - 从未命中(NULL last_accessed_at)但刚创建的对象应受保护(排序靠后);
// - 命中过但 last_accessed_at 较旧的对象应先被淘汰;
// - 从未命中且创建也最旧的对象仍应最靠前。
func TestListObjectsLRUOrder(t *testing.T) {
	cs, err := OpenCacheStore(context.Background(), ":memory:")
	if err != nil {
		t.Fatalf("open cache store: %v", err)
	}
	defer cs.Close()
	ctx := context.Background()

	now := time.Now().Unix()

	insert := func(key string, lastAccess any, createdAt int64) {
		_, err := cs.db.ExecContext(ctx,
			`INSERT INTO cache_objects (cache_key, status, path, size, digest, expires_at, last_accessed_at, hit_count, created_at)
			 VALUES (?, 'READY', ?, 1, NULL, ?, ?, 0, ?)`,
			key, "/"+key, now+3600, lastAccess, createdAt)
		if err != nil {
			t.Fatalf("insert %s: %v", key, err)
		}
	}

	// A: 从未命中(NULL)但刚创建 → 受保护,排序最靠后
	insert("asset:A", nil, now)
	// B: 命中过(last_access 较旧) → 中间
	insert("asset:B", now-7200, now-7200)
	// C: 从未命中(NULL)且创建也最旧 → 最靠前(应最先淘汰)
	insert("asset:C", nil, now-14400)

	objs, err := cs.ListObjects(ctx)
	if err != nil {
		t.Fatalf("ListObjects: %v", err)
	}
	if len(objs) != 3 {
		t.Fatalf("expected 3 objects, got %d", len(objs))
	}

	want := []string{"asset:C", "asset:B", "asset:A"}
	for i, k := range want {
		if objs[i].CacheKey != k {
			t.Fatalf("objs[%d] = %s, want %s (full order: %s, %s, %s)",
				i, objs[i].CacheKey, k, objs[0].CacheKey, objs[1].CacheKey, objs[2].CacheKey)
		}
	}
}
