package gateway

import "sync"

// downloadLimiter 下载并发限流器(信号量)。用 mutex + 计数器替代 channel,
// 避免 setCapacity 动态调整时的 channel 迁移死锁。
type downloadLimiter struct {
	mu    sync.Mutex
	max   int
	inUse int
}

func newDownloadLimiter(max int) *downloadLimiter {
	if max <= 0 {
		return nil // 不限
	}
	return &downloadLimiter{max: max}
}

// acquire 获取一个下载槽位。ok=false 表示已达上限。
func (l *downloadLimiter) acquire() bool {
	if l == nil {
		return true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.inUse >= l.max {
		return false
	}
	l.inUse++
	return true
}

// release 释放一个下载槽位。
func (l *downloadLimiter) release() {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.inUse > 0 {
		l.inUse--
	}
}

// capacity 返回当前容量。
func (l *downloadLimiter) capacity() int {
	if l == nil {
		return -1
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.max
}

// inUse 返回当前占用数。
func (l *downloadLimiter) inUseCount() int {
	if l == nil {
		return 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.inUse
}

// setCapacity 动态调整容量(CPU 自适应)。缩小容量时,已占用槽位不受影响(下
// 次 acquire 才会受限);释放后自动对齐新容量。
func (l *downloadLimiter) setCapacity(n int) {
	if l == nil || n <= 0 {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.max = n
}