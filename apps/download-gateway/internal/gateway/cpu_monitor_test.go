package gateway

import (
	"testing"
)

func TestCPUMonitorThrottleRestore(t *testing.T) {
	cfg := &Config{
		MaxConcurrentDownloads: 100,
		CPUHighThreshold:       80,
		CPULowThreshold:        60,
		CPUThrottleRatio:       0.5,
	}
	limiter := newDownloadLimiter(cfg.MaxConcurrentDownloads)
	if limiter == nil {
		t.Fatal("newDownloadLimiter should not return nil")
	}
	m := newCPUMonitor(cfg, limiter)
	if m == nil {
		t.Fatal("newCPUMonitor should not return nil")
	}

	// 初始状态
	if m.isThrottled() {
		t.Error("should not be throttled initially")
	}
	if limiter.capacity() != 100 {
		t.Errorf("initial capacity = %d, want 100", limiter.capacity())
	}

	// 模拟高 CPU:手动触发 throttle
	m.lastCPU = 85
	m.throttle()
	if !m.isThrottled() {
		t.Error("should be throttled after throttle()")
	}
	if limiter.capacity() != 50 {
		t.Errorf("throttled capacity = %d, want 50", limiter.capacity())
	}

	// 再次 throttle 不应重复降级
	m.throttle()
	if limiter.capacity() != 50 {
		t.Errorf("double throttle capacity = %d, want 50", limiter.capacity())
	}

	// 模拟 CPU 恢复:手动触发 restore
	m.lastCPU = 40
	m.restore()
	if m.isThrottled() {
		t.Error("should not be throttled after restore()")
	}
	if limiter.capacity() != 100 {
		t.Errorf("restored capacity = %d, want 100", limiter.capacity())
	}

	// 再次 restore 不应重复
	m.restore()
	if limiter.capacity() != 100 {
		t.Errorf("double restore capacity = %d, want 100", limiter.capacity())
	}
}

func TestCPUMonitorThrottleRatio(t *testing.T) {
	cfg := &Config{
		MaxConcurrentDownloads: 200,
		CPUHighThreshold:       80,
		CPULowThreshold:        60,
		CPUThrottleRatio:       0.3,
	}
	limiter := newDownloadLimiter(cfg.MaxConcurrentDownloads)
	m := newCPUMonitor(cfg, limiter)

	m.lastCPU = 90
	m.throttle()
	if limiter.capacity() != 60 { // 200 * 0.3 = 60
		t.Errorf("capacity with ratio 0.3 = %d, want 60", limiter.capacity())
	}
}

func TestCPUMonitorThrottleMinOne(t *testing.T) {
	cfg := &Config{
		MaxConcurrentDownloads: 2,
		CPUHighThreshold:       80,
		CPULowThreshold:        60,
		CPUThrottleRatio:       0.1,
	}
	limiter := newDownloadLimiter(cfg.MaxConcurrentDownloads)
	m := newCPUMonitor(cfg, limiter)

	m.lastCPU = 90
	m.throttle()
	// 2 * 0.1 = 0.2 -> floor to 1
	if limiter.capacity() != 1 {
		t.Errorf("min capacity should be 1, got %d", limiter.capacity())
	}
}

func TestCPUMonitorDisabled(t *testing.T) {
	// limiter 为 nil 时不创建
	m := newCPUMonitor(&Config{CPUHighThreshold: 80}, nil)
	if m != nil {
		t.Error("newCPUMonitor with nil limiter should return nil")
	}

	// MaxConcurrentDownloads <= 0 时不创建
	limiter := newDownloadLimiter(0)
	if limiter != nil {
		t.Error("newDownloadLimiter(0) should return nil")
	}

	// cpuMon 的 currentCPU 在 nil 时返回 -1
	var nilMon *cpuMonitor
	if nilMon.currentCPU() != -1 {
		t.Error("nil cpuMonitor.currentCPU() should return -1")
	}
	if nilMon.isThrottled() {
		t.Error("nil cpuMonitor.isThrottled() should return false")
	}
}

func TestCPUMonitorSampleDecision(t *testing.T) {
	cfg := &Config{
		MaxConcurrentDownloads: 100,
		CPUHighThreshold:       80,
		CPULowThreshold:        60,
		CPUThrottleRatio:       0.5,
	}
	limiter := newDownloadLimiter(cfg.MaxConcurrentDownloads)
	m := newCPUMonitor(cfg, limiter)

	// 模拟 sample 逻辑: CPU = 85 (高于高水位)
	m.lastCPU = 85
	m.throttled = false
	if m.lastCPU >= m.cfg.CPUHighThreshold && !m.throttled {
		m.throttle()
	}
	if !m.throttled {
		t.Error("CPU 85 >= 80 should trigger throttle")
	}

	// 恢复
	m.lastCPU = 55
	m.throttled = true
	if m.lastCPU <= m.cfg.CPULowThreshold && m.throttled {
		m.restore()
	}
	if m.throttled {
		t.Error("CPU 55 <= 60 should trigger restore")
	}

	// 阈值边界: CPU = 80 触发
	m.lastCPU = 80
	m.throttled = false
	if m.lastCPU >= m.cfg.CPUHighThreshold && !m.throttled {
		m.throttle()
	}
	if !m.throttled {
		t.Error("CPU 80 >= 80 should trigger throttle")
	}
}