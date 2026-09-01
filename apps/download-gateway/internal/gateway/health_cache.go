package gateway

import (
	"context"
	"log/slog"
	"sync/atomic"
	"time"
)

// healthCache 后台定期执行完整健康检查,请求只读缓存结果。
// 避免高并发时每个 /readyz 请求都做磁盘 I/O 和 DB ping。
type healthCache struct {
	status     atomic.Value // *healthStatus
	diskRatio  atomic.Value // float64, 缓存磁盘使用率
	server     *server
	ticker     *time.Ticker
	done       chan struct{}
}

// healthStatus 缓存的一次健康检查结果。
type healthStatus struct {
	OK     bool
	Checks map[string]string
}

// defaultHealthCheckInterval 健康检查后台刷新间隔。
const defaultHealthCheckInterval = 30 * time.Second

// newHealthCache 创建健康检查缓存并启动后台刷新。
func newHealthCache(s *server) *healthCache {
	hc := &healthCache{
		server: s,
		done:   make(chan struct{}),
	}
	// 启动时立即执行一次检查,避免首请求等待。
	hc.refresh()
	hc.ticker = time.NewTicker(defaultHealthCheckInterval)
	go hc.loop()
	return hc
}

// loop 后台定时刷新。
func (hc *healthCache) loop() {
	for {
		select {
		case <-hc.ticker.C:
			hc.refresh()
		case <-hc.done:
			hc.ticker.Stop()
			return
		}
	}
}

// stop 停止后台刷新。
func (hc *healthCache) stop() {
	close(hc.done)
}

// refresh 执行一次完整检查并更新缓存。
func (hc *healthCache) refresh() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	checks := map[string]string{}
	ok := true

	if err := checkWritable(hc.server.cfg.CacheRoot); err != nil {
		checks["cache_root"] = err.Error()
		ok = false
	} else {
		checks["cache_root"] = "ok"
	}

	if err := hc.server.cache.Ping(ctx); err != nil {
		checks["cache_db"] = err.Error()
		ok = false
	} else {
		checks["cache_db"] = "ok"
	}

	if err := hc.server.repo.Ping(ctx); err != nil {
		checks["control_db"] = err.Error()
		ok = false
	} else {
		checks["control_db"] = "ok"
	}

	hc.status.Store(&healthStatus{
		OK:     ok,
		Checks: checks,
	})

	// 同时缓存磁盘使用率,供 /metrics 端点使用
	ratio, _, _ := diskUsage(hc.server.cfg.CacheRoot)
	hc.diskRatio.Store(ratio)

	if !ok {
		slog.Warn("health_check_degraded", "checks", checks)
	}
}

// get 返回当前缓存的状态(永不返回 nil:首次 refresh 在构造时完成)。
func (hc *healthCache) get() *healthStatus {
	v := hc.status.Load()
	if v == nil {
		return &healthStatus{OK: false, Checks: map[string]string{"init": "not_ready"}}
	}
	return v.(*healthStatus)
}

// cachedDiskRatio 返回缓存的磁盘使用比例(供 metrics 端点)。
func (hc *healthCache) cachedDiskRatio() float64 {
	v := hc.diskRatio.Load()
	if v == nil {
		return -1
	}
	return v.(float64)
}