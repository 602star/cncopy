//go:build linux

package gateway

import "math"

// initPlatformCPU 初始化 Linux 进程 CPU 采样状态（复用 procstat_linux.go 中的 procCPUTimes）。
func initPlatformCPU(m *cpuMonitor) {
	m.platform = &procCPUTimes{}
}

// readCPU 采样当前进程的 CPU 占用百分比（0-100）；首次采样或不可用返回 -1。
func readCPU(m *cpuMonitor) int {
	p, ok := m.platform.(*procCPUTimes)
	if !ok || p == nil {
		return -1
	}
	_, pct := p.sample()
	if pct < 0 {
		return -1
	}
	v := int(math.Round(pct))
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}
