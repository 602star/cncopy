//go:build windows

package gateway

// initPlatformCPU 初始化平台相关的 CPU 采样状态。
// 累计 CPU 时间的读取与增量换算统一在 procstat_windows.go 的 procCPUTimes 中实现,
// 与观测用的 procSampler 共用同一套 syscall 逻辑。
func initPlatformCPU(m *cpuMonitor) {
	m.platform = &procCPUTimes{}
}

// readCPU 读取当前进程 CPU 占用百分比(0-100)。首次调用返回 -1(仅填充基准),
// 采样失败同样返回 -1(调用方按「不调整」处理)。
func readCPU(m *cpuMonitor) int {
	p, ok := m.platform.(*procCPUTimes)
	if !ok {
		return -1
	}
	_, percent := p.sample()
	if percent < 0 {
		return -1
	}
	return int(percent)
}
