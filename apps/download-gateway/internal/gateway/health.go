package gateway

import (
	"context"
	"net/http"
	"os"
	"time"
)

// 同一份就绪结果用于探针和两种上报方式，排水节点停止接收新流量。
func (s *server) routingReady() bool {
	return s.draining.Load() == 0 && s.healthCache != nil && s.healthCache.get().OK
}

// readyHandler 真实依赖校验(§22.13):从 healthCache 读取缓存状态,不再实时做 I/O。
func (s *server) readyHandler(w http.ResponseWriter, r *http.Request) {
	status := http.StatusOK
	state := "ok"
	var checks map[string]string

	if s.healthCache != nil {
		hs := s.healthCache.get()
		checks = hs.Checks
		if !s.routingReady() {
			status = http.StatusServiceUnavailable
			state = "degraded"
		}
	} else {
		// 无缓存时回退到实时检查(向后兼容单端口模式)
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()

		checks = map[string]string{}
		ok := true

		if err := checkWritable(s.cfg.CacheRoot); err != nil {
			checks["cache_root"] = err.Error()
			ok = false
		} else {
			checks["cache_root"] = "ok"
		}

		if err := s.cache.Ping(ctx); err != nil {
			checks["cache_db"] = err.Error()
			ok = false
		} else {
			checks["cache_db"] = "ok"
		}

		if err := s.repo.Ping(ctx); err != nil {
			checks["control_db"] = err.Error()
			ok = false
		} else {
			checks["control_db"] = "ok"
		}

		if !ok {
			status = http.StatusServiceUnavailable
			state = "degraded"
		}
	}

	writeJSON(w, status, map[string]any{"status": state, "checks": checks})
}

// metricsHandler 输出 Prometheus 文本指标(§22.12)。磁盘使用率从 healthCache 读取缓存,
// 运行时占用(CPU / 内存 / goroutine)来自 procSampler 的最近一次采样。
func (s *server) metricsHandler(w http.ResponseWriter, _ *http.Request) {
	ratio := -1.0
	if s.healthCache != nil {
		ratio = s.healthCache.cachedDiskRatio()
	} else {
		ratio, _, _ = diskUsage(s.cfg.CacheRoot)
	}

	state := prometheusState{
		cacheDiskRatio:   ratio,
		proc:             s.proc.snapshot(),
		concurrencyLimit: s.limiter.capacity(),
		concurrencyInUse: s.limiter.inUseCount(),
		cpuThrottled:     s.cpuMon.isThrottled(),
	}
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	s.metrics.writePrometheus(w, state)
}

// checkWritable 尝试在 dir 创建并删除临时文件,验证可写。
func checkWritable(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".write-test-*")
	if err != nil {
		return err
	}
	name := f.Name()
	f.Close()
	return os.Remove(name)
}
