package gateway

import (
	"sync"
	"sync/atomic"
)

// fetchCoordinator 按 cache_key 协调 MISS 回源,保证同一时刻只有一个 owner fetch。
type fetchCoordinator struct {
	mu      sync.Mutex
	entries map[string]*fetchEntry
}

type fetchEntry struct {
	cached  atomic.Int64 // 已写入临时文件的字节数，供取消回调判断是否继续回填
	bypass  bool
	prewarm bool // 仅 owner 写入，等待者在 done 关闭后读取
	key     string
	done    chan struct{}
}

func newFetchCoordinator() *fetchCoordinator {
	return &fetchCoordinator{entries: make(map[string]*fetchEntry)}
}

// acquire 返回 (entry, isOwner)。isOwner=true 表示调用者应执行回源;否则为 waiter。
func (c *fetchCoordinator) acquire(key string) (*fetchEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if e, ok := c.entries[key]; ok {
		return e, false
	}
	e := &fetchEntry{key: key, done: make(chan struct{})}
	c.entries[key] = e
	return e, true
}

// release 先在锁内移除 entry 再唤醒等待者,避免新请求在窗口内拿到已关闭的失败 entry。
func (c *fetchCoordinator) release(e *fetchEntry) {
	c.mu.Lock()
	// 已切换直传或完成提交时可提前唤醒等待者。延迟清理不能误删下一轮回源。
	if c.entries[e.key] != e {
		c.mu.Unlock()
		return
	}
	delete(c.entries, e.key)
	c.mu.Unlock()
	close(e.done)
}
