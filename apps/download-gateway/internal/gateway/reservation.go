package gateway

import "sync"

// 对同一网关的下载与预热统一预留。已落盘的字节由文件系统统计，避免重复计入。
type diskBudget struct {
	mu      sync.Mutex
	pending int64
	usage   func(string) (float64, uint64, uint64)
}

type reservation struct {
	budget    *diskBudget
	remaining int64
}

func (s *server) reserveCache(size int64) *reservation {
	b := &s.disk
	b.mu.Lock()
	defer b.mu.Unlock()
	usage := b.usage
	if usage == nil {
		usage = diskUsage
	}
	ratio, used, total := usage(s.cfg.CacheRoot)
	ceiling := total / 100 * uint64(s.policy.HighWatermark)
	if ratio < 0 || size <= 0 || used >= ceiling || uint64(b.pending) >= ceiling-used || uint64(size) > ceiling-used-uint64(b.pending) {
		s.metrics.cachePressure.Add(1)
		return nil
	}
	b.pending += size
	return &reservation{budget: b, remaining: size}
}

func (r *reservation) consume(n int64) {
	r.budget.mu.Lock()
	defer r.budget.mu.Unlock()
	n = min(n, r.remaining)
	r.remaining -= n
	r.budget.pending -= n
}

func (r *reservation) release() { r.consume(r.remaining) }
