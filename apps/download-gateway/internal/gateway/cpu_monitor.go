package gateway

import (
	"log/slog"
	"sync"
	"time"
)

// cpuMonitor 周期性采样进程 CPU 占用率,在 CPU 高负载时自动缩减下载并发。
// 平台相关采样逻辑在 cpu_monitor_windows.go / cpu_monitor_other.go 中。
type cpuMonitor struct {
	cfg     *Config
	limiter *downloadLimiter

	mu          sync.Mutex
	originalMax int     // 原始 max(首次降级时记录)
	throttled   bool    // 是否处于降级状态
	lastCPU     int     // 最近一次采样的 CPU 百分比
	interval    time.Duration
	done        chan struct{}

	// platform 平台相关采样状态(Windows: *platformCPUState, 其他: nil)
	platform any
}

const defaultCPUSampleInterval = 5 * time.Second

// newCPUMonitor 创建 CPU 监控器。当 limiter 为 nil 或 MaxConcurrentDownloads<=0 时,
// 不启动监控(返回 nil)。
func newCPUMonitor(cfg *Config, limiter *downloadLimiter) *cpuMonitor {
	if limiter == nil || cfg.MaxConcurrentDownloads <= 0 {
		return nil
	}
	if cfg.CPUHighThreshold <= 0 || cfg.CPUHighThreshold > 100 {
		return nil
	}
	m := &cpuMonitor{
		cfg:         cfg,
		limiter:     limiter,
		originalMax: cfg.MaxConcurrentDownloads,
		interval:    defaultCPUSampleInterval,
		done:        make(chan struct{}),
	}
	initPlatformCPU(m)
	return m
}

// start 启动后台 CPU 采样循环。
func (m *cpuMonitor) start() {
	if m == nil {
		return
	}
	// 先采样一次,填充基准值
	readCPU(m)
	go m.loop()
	slog.Info("cpu_monitor_started",
		"high_threshold", m.cfg.CPUHighThreshold,
		"low_threshold", m.cfg.CPULowThreshold,
		"throttle_ratio", m.cfg.CPUThrottleRatio,
		"interval", m.interval,
	)
}

// stop 停止 CPU 监控。
func (m *cpuMonitor) stop() {
	if m == nil {
		return
	}
	close(m.done)
}

// loop 后台采样循环。
func (m *cpuMonitor) loop() {
	ticker := time.NewTicker(m.interval)
	defer ticker.Stop()
	for {
		select {
		case <-m.done:
			return
		case <-ticker.C:
			m.sample()
		}
	}
}

// sample 执行一次 CPU 采样并根据阈值调整限流器容量。
// 整个判定过程持锁,避免与 isThrottled()/currentCPU() 的 data race。
func (m *cpuMonitor) sample() {
	cpu := readCPU(m)

	m.mu.Lock()
	defer m.mu.Unlock()

	m.lastCPU = cpu
	if cpu < 0 {
		return // 采样失败或首次基准,不调整
	}

	if cpu >= m.cfg.CPUHighThreshold && !m.throttled {
		m.throttleLocked()
	} else if cpu <= m.cfg.CPULowThreshold && m.throttled {
		m.restoreLocked()
	}
}

// throttleLocked 缩减下载并发容量(调用方必须持有 m.mu)。
func (m *cpuMonitor) throttleLocked() {
	if m.throttled {
		return
	}

	currentMax := m.limiter.capacity()
	if currentMax < 0 {
		return
	}
	m.originalMax = currentMax

	newMax := int(float64(m.originalMax) * m.cfg.CPUThrottleRatio)
	if newMax < 1 {
		newMax = 1
	}

	m.limiter.setCapacity(newMax)
	m.throttled = true

	slog.Warn("cpu_throttle_engaged",
		"cpu_percent", m.lastCPU,
		"high_threshold", m.cfg.CPUHighThreshold,
		"original_max", m.originalMax,
		"new_max", newMax,
	)
}

// restoreLocked 恢复下载并发到原始容量(调用方必须持有 m.mu)。
func (m *cpuMonitor) restoreLocked() {
	if !m.throttled {
		return
	}

	m.limiter.setCapacity(m.originalMax)
	m.throttled = false

	slog.Info("cpu_throttle_released",
		"cpu_percent", m.lastCPU,
		"low_threshold", m.cfg.CPULowThreshold,
		"restored_max", m.originalMax,
	)
}

// throttle 公开降级入口(供测试用),内部持锁。
func (m *cpuMonitor) throttle() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.throttleLocked()
}

// restore 公开恢复入口(供测试用),内部持锁。
func (m *cpuMonitor) restore() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.restoreLocked()
}

// currentCPU 返回最近一次采样的 CPU 百分比,-1 表示不支持或未采样。
func (m *cpuMonitor) currentCPU() int {
	if m == nil {
		return -1
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.lastCPU
}

// isThrottled 返回是否处于降级状态。
func (m *cpuMonitor) isThrottled() bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.throttled
}